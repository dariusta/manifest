import { Entity, Column, PrimaryColumn, Index } from 'typeorm';
import { timestampType, timestampDefault } from '../common/utils/postgres-sql';
import type { SubscriptionPoolMode } from '../routing/routing-core/subscription-pool';

/**
 * Per-tenant policy for one provider's subscription connections.
 * Missing row means `off`: the proxy keeps using the priority-0 connection
 * and never walks siblings. That default is load-bearing — silent sibling
 * hopping used to drain a plan the operator had not assigned.
 */
@Entity('subscription_pools')
@Index('subscription_pools_tenant_provider', ['tenant_id', 'provider'], { unique: true })
export class SubscriptionPool {
  @PrimaryColumn('varchar')
  id!: string;

  @Column('varchar')
  tenant_id!: string;

  /** Canonical provider id, stored lowercase. */
  @Column('varchar')
  provider!: string;

  @Column('varchar', { default: 'off' })
  mode!: SubscriptionPoolMode;

  @Column(timestampType(), { default: timestampDefault() })
  updated_at!: string;
}
