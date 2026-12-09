import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, LessThan, Like, Not, Repository } from 'typeorm';
import { TenantProvider } from '../entities/tenant-provider.entity';
import { ModelDiscoveryService } from './model-discovery.service';

/** A catalog older than this is re-discovered on the next daily run. */
export const SCHEDULED_REFRESH_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const MAX_CATALOGS_PER_RUN = 500;

const REFRESH_CONCURRENCY = 4;
/**
 * Advisory-lock key for the daily catalog sweep. Distinct from every other
 * lock in the backend (migration 4011985, recording retention 4011986,
 * re-encryption 4011987, backfills 1792000000, agent-usage rollup 1802700000,
 * setup 9001) so an unrelated pass can never cancel this sweep, or be skipped
 * because this sweep is running.
 */
export const REFRESH_LOCK_KEY = 4011988;
const TRY_LOCK_SQL = 'SELECT pg_try_advisory_lock($1::bigint) AS acquired';
const UNLOCK_SQL = 'SELECT pg_advisory_unlock($1::bigint)';

/**
 * Re-discovers the cached model catalogs of every active provider connection
 * once a day, so newly released models appear (and retired ones disappear)
 * without anyone pressing "Refresh models".
 */
@Injectable()
export class ScheduledModelRefreshService {
  private readonly logger = new Logger(ScheduledModelRefreshService.name);
  private readonly dbPoolMax: number;

  constructor(
    @InjectRepository(TenantProvider)
    private readonly providerRepo: Repository<TenantProvider>,
    private readonly discovery: ModelDiscoveryService,
    private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    this.dbPoolMax = config.get<number>('app.dbPoolMax') ?? 10;
  }

  /**
   * Re-discover stale catalogs. The advisory lock keeps replicas from
   * refreshing the same rows at once; returns how many rows were attempted.
   */
  @Cron(CronExpression.EVERY_DAY_AT_5AM, {
    name: 'scheduled-model-refresh',
    waitForCompletion: true,
  })
  async refreshStaleCatalogs(now = Date.now()): Promise<number> {
    // The lock pins one pooled connection for the whole run while discovery
    // writes need another; with a single-connection pool that would deadlock.
    if (this.dbPoolMax < 2) {
      this.logger.warn('Scheduled model refresh skipped: DB_POOL_MAX must be at least 2');
      return 0;
    }
    const queryRunner = this.dataSource.createQueryRunner();
    let acquired = false;
    try {
      await queryRunner.connect();
      const lockRows = (await queryRunner.query(TRY_LOCK_SQL, [REFRESH_LOCK_KEY])) as Array<{
        acquired?: boolean;
      }>;
      acquired = lockRows[0]?.acquired === true;
      if (!acquired) return 0;

      const due = await this.findDue(now);
      for (let i = 0; i < due.length; i += REFRESH_CONCURRENCY) {
        await Promise.all(due.slice(i, i + REFRESH_CONCURRENCY).map((p) => this.refresh(p)));
      }
      if (due.length > 0) {
        this.logger.log(`Scheduled model refresh attempted ${due.length} provider catalog(s)`);
      }
      return due.length;
    } catch (error) {
      this.logger.error(
        `Scheduled model refresh failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    } finally {
      if (acquired) {
        await queryRunner.query(UNLOCK_SQL, [REFRESH_LOCK_KEY]).catch(() => undefined);
      }
      await queryRunner.release().catch(() => undefined);
    }
  }

  private async findDue(now: number): Promise<TenantProvider[]> {
    const cutoff = now - SCHEDULED_REFRESH_MAX_AGE_MS;
    // Custom-provider rows have no fetcher config and no key to decrypt: their
    // catalogs live on `custom_providers`, entered by hand. They are excluded
    // from the query, and skipped again in-process if one still arrives, so the
    // sweep never logs a missing-fetcher warning or attempts a decrypt for them.
    const stale = await this.providerRepo.find({
      where: [
        {
          is_active: true,
          models_fetched_at: LessThan(new Date(cutoff).toISOString()),
          provider: Not(Like('custom:%')),
        },
        { is_active: true, models_fetched_at: IsNull(), provider: Not(Like('custom:%')) },
      ],
      order: { models_fetched_at: { direction: 'ASC', nulls: 'FIRST' }, id: 'ASC' },
      take: MAX_CATALOGS_PER_RUN,
    });
    return stale.filter((p) => !p.provider.startsWith('custom:')).slice(0, MAX_CATALOGS_PER_RUN);
  }

  private async refresh(provider: TenantProvider): Promise<void> {
    try {
      await this.discovery.discoverModels(provider);
    } catch (error) {
      this.logger.warn(
        `Scheduled model refresh failed for ${provider.provider} (tenant ${provider.tenant_id}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
