import 'reflect-metadata';
import { SELF_DECLARED_DEPS_METADATA } from '@nestjs/common/constants';
import { TenantProvidersController } from '../tenant-providers.controller';
import { ProxyService } from '../proxy/proxy.service';
import { SubscriptionPoolService } from '../routing-core/subscription-pool.service';

/**
 * `SubscriptionPoolService | null` is emitted as `Object` in design:paramtypes,
 * which Nest cannot resolve. With @Optional() it then injects null and the Pool
 * page answers 503. Both consumers must name the class with @Inject().
 */
describe('SubscriptionPoolService injection', () => {
  it.each([
    ['TenantProvidersController', TenantProvidersController],
    ['ProxyService', ProxyService],
  ])('%s declares an explicit SubscriptionPoolService token', (_name, target) => {
    const declared = (Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, target) ?? []) as Array<{
      index: number;
      param: unknown;
    }>;
    expect(declared.some((dep) => dep.param === SubscriptionPoolService)).toBe(true);
  });
});
