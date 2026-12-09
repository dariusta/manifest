import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import type { ModelRoute } from 'manifest-shared';
import { SubscriptionPool } from '../../entities/subscription-pool.entity';
import { ProviderKeyService } from './provider-key.service';
import { ProviderCredentialHealthService } from './provider-credential-health.service';
import {
  normalizeMemberLabels,
  orderPoolMembers,
  SUBSCRIPTION_POOL_MAX_MEMBERS,
  SUBSCRIPTION_POOL_NAME_MAX_LENGTH,
  type PoolMember,
  type SubscriptionPoolMode,
} from './subscription-pool';

export interface SubscriptionPoolView {
  id: string;
  provider: string;
  name: string;
  mode: SubscriptionPoolMode;
  members: string[];
}

export interface SubscriptionPoolInput {
  provider: string;
  name: string;
  mode: SubscriptionPoolMode;
  members: string[];
}

export type SubscriptionPoolUpdate = Partial<Omit<SubscriptionPoolInput, 'provider'>>;

/**
 * Named pools of one provider's subscription connections. A pool is inert
 * until a route names it; the proxy then calls {@link expandRoute} to turn
 * that route into one hop per member.
 */
@Injectable()
export class SubscriptionPoolService {
  /** Per-process cycle cursor per pool. A restart starts each pool over. */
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
      .map(toView)
      .sort((a, b) => a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name));
  }

  async create(tenantId: string, input: SubscriptionPoolInput): Promise<SubscriptionPoolView> {
    const provider = canonicalProvider(input.provider);
    const name = this.requireName(input.name);
    await this.requireUniqueName(tenantId, provider, name);
    const members = await this.requireMembers(tenantId, provider, input.members);
    const row = await this.pools.save(
      this.pools.create({
        id: randomUUID(),
        tenant_id: tenantId,
        provider,
        name,
        mode: input.mode,
        members,
        updated_at: new Date().toISOString(),
      }),
    );
    return toView(row);
  }

  async update(
    tenantId: string,
    id: string,
    input: SubscriptionPoolUpdate,
  ): Promise<SubscriptionPoolView> {
    const row = await this.requirePool(tenantId, id);
    if (input.name !== undefined) {
      const name = this.requireName(input.name);
      if (name.toLowerCase() !== row.name.toLowerCase()) {
        await this.requireUniqueName(tenantId, row.provider, name);
      }
      row.name = name;
    }
    if (input.mode !== undefined) row.mode = input.mode;
    if (input.members !== undefined) {
      row.members = await this.requireMembers(tenantId, row.provider, input.members);
    }
    row.updated_at = new Date().toISOString();
    return toView(await this.pools.save(row));
  }

  async remove(tenantId: string, id: string): Promise<void> {
    const row = await this.requirePool(tenantId, id);
    await this.pools.remove(row);
    this.cursors.delete(id);
  }

  /**
   * One route per pool member, in the order this request should try them.
   * Returns [] when the route names no usable pool (missing, another
   * provider's, not a subscription route, or no member still connected); the
   * caller then falls back to the plain route.
   */
  async expandRoute(input: {
    tenantId: string;
    agentId?: string;
    route: ModelRoute;
  }): Promise<ModelRoute[]> {
    const { route } = input;
    if (!route.pool || route.authType !== 'subscription') return [];
    const pool = await this.pools.findOne({ where: { id: route.pool, tenant_id: input.tenantId } });
    if (!pool || pool.provider !== route.provider.toLowerCase()) return [];
    const keys = await this.providerKeys.getProviderKeys(
      input.tenantId,
      route.provider,
      'subscription',
      input.agentId,
    );
    const byLabel = new Map(
      keys
        .filter((key) => key.apiKey !== null && key.label.trim() !== '')
        .map((key) => [key.label.toLowerCase(), key.label]),
    );
    const members: PoolMember[] = [];
    for (const stored of pool.members) {
      const label = byLabel.get(stored.toLowerCase());
      if (!label) continue;
      members.push({
        label,
        exhausted: this.credentialHealth.isExhausted({
          tenantId: input.tenantId,
          provider: route.provider,
          authType: 'subscription',
          label,
        }),
      });
    }
    const ordered = orderPoolMembers(members, pool.mode, this.cursors.get(pool.id) ?? 0);
    if (pool.mode === 'cycle' && members.length > 0) this.cursors.set(pool.id, ordered.nextCursor);
    const { pool: _pool, ...plain } = route;
    return ordered.labels.map((keyLabel) => ({ ...plain, keyLabel }));
  }

  private requireName(raw: string): string {
    const name = raw.trim();
    if (!name) throw new BadRequestException('Pool name is required');
    if (name.length > SUBSCRIPTION_POOL_NAME_MAX_LENGTH) {
      throw new BadRequestException(
        `Pool name must be at most ${SUBSCRIPTION_POOL_NAME_MAX_LENGTH} characters`,
      );
    }
    return name;
  }

  private async requireUniqueName(tenantId: string, provider: string, name: string): Promise<void> {
    const rows = await this.pools.find({ where: { tenant_id: tenantId, provider } });
    if (rows.some((row) => row.name.toLowerCase() === name.toLowerCase())) {
      throw new ConflictException(`A ${provider} pool named "${name}" already exists`);
    }
  }

  /** Members must be subscription connections of this provider, by label. */
  private async requireMembers(
    tenantId: string,
    provider: string,
    labels: readonly string[],
  ): Promise<string[]> {
    const members = normalizeMemberLabels(labels);
    if (!members || members.length === 0) {
      throw new BadRequestException('A pool needs at least one connection');
    }
    if (members.length > SUBSCRIPTION_POOL_MAX_MEMBERS) {
      throw new BadRequestException(
        `A pool can hold at most ${SUBSCRIPTION_POOL_MAX_MEMBERS} connections`,
      );
    }
    const keys = await this.providerKeys.getProviderKeys(tenantId, provider, 'subscription');
    const known = new Map(keys.map((key) => [key.label.toLowerCase(), key.label]));
    return members.map((label) => {
      const match = known.get(label.toLowerCase());
      if (!match) {
        throw new BadRequestException(`"${label}" is not a ${provider} subscription connection`);
      }
      return match;
    });
  }

  private async requirePool(tenantId: string, id: string): Promise<SubscriptionPool> {
    const row = await this.pools.findOne({ where: { id, tenant_id: tenantId } });
    if (!row) throw new NotFoundException('Pool not found');
    return row;
  }
}

function toView(row: SubscriptionPool): SubscriptionPoolView {
  return {
    id: row.id,
    provider: row.provider,
    name: row.name,
    mode: row.mode,
    members: Array.isArray(row.members) ? row.members : [],
  };
}

export function canonicalProvider(provider: string): string {
  const trimmed = provider.trim().toLowerCase();
  if (!trimmed || trimmed.length > 80) {
    throw new NotFoundException('Provider not found');
  }
  return trimmed;
}
