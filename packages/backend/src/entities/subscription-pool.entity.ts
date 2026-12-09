import { Entity, Column, PrimaryColumn } from 'typeorm';
import { timestampType, timestampDefault } from '../common/utils/postgres-sql';
import type { SubscriptionPoolMode } from '../routing/routing-core/subscription-pool';

/**
 * A named, ordered group of one provider's subscription connections. A pool
 * only takes effect when a route names it (`ModelRoute.pool`); the proxy then
 * expands that route into one hop per member. A provider can have any number
 * of pools, and one connection can belong to several.
 *
 * Name uniqueness is per (tenant, provider), case-insensitive, enforced by the
 * `subscription_pools_tenant_provider_name` index in migration 1803400000000.
 */
@Entity('subscription_pools')
export class SubscriptionPool {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  /** Canonical provider id, stored lowercase. */
  @Column('varchar')
  provider!: string;

  @Column('varchar', { length: 80, default: 'Default' })
  name!: string;

  @Column('varchar', { default: 'failover' })
  mode!: SubscriptionPoolMode;

  /** Member connection labels, in the order they are tried. */
  @Column('jsonb', { default: () => "'[]'" })
  members!: string[];

  @Column(timestampType(), { default: timestampDefault() })
  updated_at!: string;
}
