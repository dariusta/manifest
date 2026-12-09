import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import type { AuthType, ModelRoute } from 'manifest-shared';
import { SubscriptionPool } from '../../entities/subscription-pool.entity';
import { ProviderKeyService } from './provider-key.service';
import { ProviderCredentialHealthService } from './provider-credential-health.service';
import {
  parseSubscriptionPoolMode,
  pickCycledMember,
  subscriptionBackupRoutes,
  type PoolMember,
  type SubscriptionPoolMode,
} from './subscription-pool';

export interface SubscriptionPoolView {
  provider: string;
  mode: SubscriptionPoolMode;
}

/**
 * Operator-chosen sharing policy for a provider's subscription connections.
 * The proxy asks this before it picks a primary label and again when it
 * builds the fallback chain. A missing row is `off`.
 */
@Injectable()
export class SubscriptionPoolService {
  /** Per-process cycle cursor. A restart starts over at the first connection. */
  private readonly cursors = new Map<string, number>();

  constructor(
    @InjectRepository(SubscriptionPool)
    private readonly pools: Repository<SubscriptionPool>,
    private readonly providerKeys: ProviderKeyService,
    private readonly credentialHealth: ProviderCredentialHealthService,
  ) {}

  async list(tenantId: string): Promise<SubscriptionPoolView[]> {
    const rows = await this.pools.find({ where: { tenant_id: tenantId } });
    return rows
      .map((row) => ({ provider: row.provider, mode: row.mode }))
      .sort((a, b) => a.provider.localeCompare(b.provider));
  }

  async getMode(tenantId: string, provider: string): Promise<SubscriptionPoolMode> {
    const row = await this.findRow(tenantId, provider);
    return row?.mode ?? 'off';
  }

  async setMode(
    tenantId: string,
    provider: string,
    mode: SubscriptionPoolMode,
  ): Promise<SubscriptionPoolView> {
    const canonical = canonicalProvider(provider);
    const now = new Date().toISOString();
    const existing = await this.findRow(tenantId, canonical);
    if (existing) {
      existing.mode = mode;
      existing.updated_at = now;
      await this.pools.save(existing);
      return { provider: existing.provider, mode };
    }
    const created = await this.pools.save(
      this.pools.create({
        id: randomUUID(),
        tenant_id: tenantId,
        provider: canonical,
        mode,
        updated_at: now,
      }),
    );
    return { provider: created.provider, mode: created.mode };
  }

  /**
   * Label to pin as the primary when cycle mode is on and the route did not
   * already name a connection. Returns undefined to keep the priority-0 key.
   */
  async cycledLabel(input: {
    tenantId: string;
    agentId?: string;
    provider: string;
    authType?: AuthType;
    pinnedLabel?: string | null;
  }): Promise<string | undefined> {
    if (input.pinnedLabel?.trim()) return undefined;
    if (input.authType !== 'subscription') return undefined;
    const mode = await this.getMode(input.tenantId, input.provider);
    if (mode !== 'cycle') return undefined;
    const members = await this.members(
      input.tenantId,
      input.provider,
      input.authType,
      input.agentId,
    );
    const cursorKey = this.cursorKey(input.tenantId, input.provider);
    const picked = pickCycledMember(members, this.cursors.get(cursorKey) ?? 0);
    if (!picked) return undefined;
    this.cursors.set(cursorKey, picked.nextCursor);
    return picked.label;
  }

  /**
   * Fallback routes with same-provider subscription backups inserted first.
   * Unchanged when the pool is off or the hop is not a subscription.
   */
  async withBackups(input: {
    tenantId: string;
    agentId?: string;
    provider: string;
    authType?: AuthType;
    model: string;
    excludeLabel?: string | null;
    existing: ModelRoute[];
  }): Promise<ModelRoute[]> {
    if (input.authType !== 'subscription') return input.existing;
    const mode = await this.getMode(input.tenantId, input.provider);
    if (mode === 'off') return input.existing;
    const members = await this.members(
      input.tenantId,
      input.provider,
      input.authType,
      input.agentId,
    );
    return subscriptionBackupRoutes({
      provider: input.provider,
      authType: input.authType,
      model: input.model,
      mode,
      members,
      excludeLabel: input.excludeLabel,
      existing: input.existing,
    });
  }

  /** Rejects a mode the wire format does not know. Used by the HTTP boundary. */
  requireMode(value: unknown): SubscriptionPoolMode {
    const mode = parseSubscriptionPoolMode(value);
    if (!mode) throw new BadRequestException('mode must be off, failover, or cycle');
    return mode;
  }

  private async members(
    tenantId: string,
    provider: string,
    authType: AuthType,
    agentId?: string,
  ): Promise<PoolMember[]> {
    const keys = await this.providerKeys.getProviderKeys(tenantId, provider, authType, agentId);
    return keys
      .filter((key) => key.apiKey !== null && key.label.trim() !== '')
      .map((key) => ({
        label: key.label,
        exhausted: this.credentialHealth.isExhausted({
          tenantId,
          provider,
          authType,
          label: key.label,
        }),
      }));
  }

  private async findRow(tenantId: string, provider: string): Promise<SubscriptionPool | null> {
    return this.pools.findOne({
      where: { tenant_id: tenantId, provider: canonicalProvider(provider) },
    });
  }

  private cursorKey(tenantId: string, provider: string): string {
    return `${tenantId}\0${canonicalProvider(provider)}`;
  }
}

export function canonicalProvider(provider: string): string {
  const trimmed = provider.trim().toLowerCase();
  if (!trimmed || trimmed.length > 80) {
    throw new NotFoundException('Provider not found');
  }
  return trimmed;
}
