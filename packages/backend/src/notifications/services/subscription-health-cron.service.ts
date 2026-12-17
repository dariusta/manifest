import {
  Injectable,
  Logger,
  Inject,
  forwardRef,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { subscriptionNeedsAttention } from 'manifest-shared';
import { ConnectionTestService } from '../../connection-test/connection-test.service';
import { TenantProvider } from '../../entities/tenant-provider.entity';
import { Tenant } from '../../entities/tenant.entity';
import { ManifestRuntimeService } from '../../common/services/manifest-runtime.service';
import { NotificationEmailService } from './notification-email.service';
import { EmailProviderConfigService } from './email-provider-config.service';
import { NotificationLogService, formatNotificationTimestamp } from './notification-log.service';

/**
 * Subscription-relink watchdog.
 *
 * Migration-free by design: no health columns on `tenant_providers`.
 * Consecutive-failure counts live in memory (best-effort — a restart resets
 * the streak, and the next failing run re-alerts, which is the safe
 * direction). Per-run alert dedupe reuses the existing `notification_logs`
 * table with a synthetic `subscription-health` rule id + a daily period, so
 * a still-broken account produces at most one email per day rather than one
 * per cron tick.
 *
 * Only `subscription` auth-type connections are checked — API-key (BYOK)
 * rows have no relink action, so alerting on them would just be noise.
 *
 * Only a rejected login alerts (`needs_reconnect`: a missing credential, a
 * refresh the provider refused, or a 401/403). Usage limits, rate limits,
 * and provider hiccups are recorded in the dashboard snapshot but never
 * emailed.
 */
@Injectable()
export class SubscriptionHealthCronService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SubscriptionHealthCronService.name);

  /**
   * connectionId -> consecutive failing runs. Cleared on the first `ok` or
   * `untestable` result. In-memory on purpose: no migration, and a restart
   * can only cause a re-alert, never a missed one.
   */
  private readonly consecutiveFailures = new Map<string, number>();

  /** Delay before the post-boot sweep so startup probes don't race migrations. */
  private static readonly BOOT_SWEEP_DELAY_MS = 120_000;

  private bootSweepTimer: ReturnType<typeof setTimeout> | null = null;

  /** True while a sweep is running, so two sweeps never interleave. */
  private sweepRunning = false;

  constructor(
    @InjectRepository(TenantProvider)
    private readonly providerRepo: Repository<TenantProvider>,
    @InjectRepository(Tenant)
    private readonly tenantRepo: Repository<Tenant>,
    @Inject(forwardRef(() => ConnectionTestService))
    private readonly connectionTest: ConnectionTestService,
    private readonly emailService: NotificationEmailService,
    private readonly emailProviderConfigService: EmailProviderConfigService,
    private readonly runtime: ManifestRuntimeService,
    private readonly notificationLog: NotificationLogService,
  ) {}

  onApplicationBootstrap() {
    // A deploy shouldn't leave health unknown until the next 4am tick.
    // One sweep two minutes after boot; the timer is cleared on shutdown.
    this.bootSweepTimer = setTimeout(() => {
      this.bootSweepTimer = null;
      void this.checkSubscriptionHealth().catch((err) =>
        this.logger.error(`Boot subscription-health sweep failed: ${err}`),
      );
    }, SubscriptionHealthCronService.BOOT_SWEEP_DELAY_MS);
    this.bootSweepTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.bootSweepTimer) {
      clearTimeout(this.bootSweepTimer);
      this.bootSweepTimer = null;
    }
  }

  /**
   * Daily sweep: test every active subscription connection, alert once per
   * day per still-broken account. Accepts an optional tenant id so a single
   * tenant can be swept on demand (same pattern as the threshold cron).
   *
   * Hourly pings were burning quota and manufacturing the very usage-limit
   * failures the banner then showed; daily is frequent enough for a state
   * that only changes when a human relinks or a provider kills a plan.
   */
  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async checkSubscriptionHealth(tenantId?: string): Promise<number> {
    // The boot sweep and the daily tick can coincide. Two sweeps at once would
    // interleave, and a slower check that started earlier could finish last
    // and overwrite the newer result. The trigger that arrives second stands
    // down: the running sweep covers the same connections.
    if (this.sweepRunning) return 0;
    this.sweepRunning = true;
    try {
      return await this.sweep(tenantId);
    } finally {
      this.sweepRunning = false;
    }
  }

  private async sweep(tenantId?: string): Promise<number> {
    const connections = await this.providerRepo.find({
      where: {
        ...(tenantId ? { tenant_id: tenantId } : {}),
        auth_type: 'subscription',
        is_active: true,
      },
    });
    if (!connections.length) return 0;

    let alerted = 0;
    for (const connection of connections) {
      try {
        const result = await this.connectionTest.test(connection.tenant_id, connection.id);
        // Only a rejected login is worth an email. Quota, rate limits, and
        // provider hiccups are recorded in the dashboard snapshot but never
        // alert, and they reset the streak — a later real failure starts fresh.
        const attention = subscriptionNeedsAttention(result.status);
        if (!attention) {
          this.consecutiveFailures.delete(connection.id);
          continue;
        }
        const streak = (this.consecutiveFailures.get(connection.id) ?? 0) + 1;
        this.consecutiveFailures.set(connection.id, streak);
        // Only attention-worthy results reach here (checked above), so the
        // status is always a real failure kind by construction.
        const failedStatus = result.status as 'needs_reconnect' | 'failed';
        const sent = await this.maybeAlert(connection, failedStatus, result.message, streak);
        if (sent) alerted++;
      } catch (err) {
        this.logger.error(`Subscription health check failed for ${connection.id}: ${err}`);
      }
    }
    return alerted;
  }

  /**
   * Alert at most once per calendar day per connection: the synthetic rule id
   * `subscription-health:<connectionId>` plus today's date as the period
   * reuses the notification_logs unique (rule_id, period_start) constraint
   * as the dedupe lock. First failure alerts immediately — a dead
   * subscription is actionable on run one, not run three.
   */
  private async maybeAlert(
    connection: TenantProvider,
    status: 'needs_reconnect' | 'failed',
    message: string,
    streak: number,
  ): Promise<boolean> {
    const now = formatNotificationTimestamp();
    const today = now.slice(0, 10);
    const ruleId = `subscription-health:${connection.id}`;
    if (await this.notificationLog.hasAlreadySent(ruleId, today)) return false;

    const fullConfig = await this.emailProviderConfigService.getFullConfig(connection.tenant_id);
    const email = await this.notificationLog.resolveRecipientEmail(
      connection.tenant_id,
      fullConfig?.notificationEmail,
    );
    if (!email) {
      this.logger.warn(
        `No email found for tenant ${connection.tenant_id}, skipping subscription-health alert for ${connection.id}`,
      );
      return false;
    }

    await this.notificationLog.insertLog({
      ruleId,
      periodStart: today,
      periodEnd: today,
      actualValue: streak,
      thresholdValue: 1,
      metricType: 'subscription_health',
      agentName: 'subscription-health',
      sentAt: now,
    });

    const testedAt = new Date().toISOString();
    return this.emailService.sendSubscriptionHealthAlert(
      email,
      {
        provider: connection.provider,
        label: connection.label,
        status,
        message,
        testedAt,
        timestamp: now,
        providersUrl: `${this.runtime.getAuthBaseUrl()}/providers/subscriptions`,
        consecutiveFailures: streak,
      },
      fullConfig ?? undefined,
    );
  }
}
