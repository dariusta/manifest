import { ServiceUnavailableException } from '@nestjs/common';
import { TenantProvidersController } from '../tenant-providers.controller';
import type { SubscriptionPoolService } from '../routing-core/subscription-pool.service';

const ctx = { tenantId: 'tenant-1', userId: 'user-1' };

function controller(
  pools: SubscriptionPoolService | null,
  providerService?: { listOwnedAgentIds: jest.Mock; reorderKeys: jest.Mock },
) {
  return new TenantProvidersController(
    {} as never,
    {} as never,
    {} as never,
    (providerService ?? { listOwnedAgentIds: jest.fn(), reorderKeys: jest.fn() }) as never,
    {} as never,
    { invalidateAgent: jest.fn(), invalidateTenant: jest.fn() } as never,
    {} as never,
    null,
    pools,
  );
}

describe('TenantProvidersController subscription pools', () => {
  it('refuses pool routes when the service is not wired', async () => {
    const ctrl = controller(null);
    await expect(ctrl.listSubscriptionPools(ctx)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('lists and saves a pool for the acting tenant', async () => {
    const pools = {
      list: jest.fn().mockResolvedValue([{ provider: 'anthropic', mode: 'cycle' }]),
      setMode: jest.fn().mockResolvedValue({ provider: 'anthropic', mode: 'failover' }),
      requireMode: jest.fn().mockReturnValue('failover'),
    };
    const ctrl = controller(pools as unknown as SubscriptionPoolService);
    await expect(ctrl.listSubscriptionPools(ctx)).resolves.toEqual({
      pools: [{ provider: 'anthropic', mode: 'cycle' }],
    });
    await expect(ctrl.setSubscriptionPool(ctx, 'Anthropic', { mode: 'failover' })).resolves.toEqual(
      {
        provider: 'anthropic',
        mode: 'failover',
      },
    );
    expect(pools.requireMode).toHaveBeenCalledWith('failover');
    expect(pools.setMode).toHaveBeenCalledWith('tenant-1', 'Anthropic', 'failover');
  });

  it('reorders subscription connections without requiring a harness', async () => {
    const providerService = {
      listOwnedAgentIds: jest.fn().mockResolvedValue(['agent-1']),
      reorderKeys: jest.fn().mockResolvedValue([
        { id: 'b', label: 'ada', priority: 0 },
        { id: 'a', label: 'victor', priority: 1 },
      ]),
    };
    const ctrl = controller(null, providerService);
    await expect(
      ctrl.reorderConnectionKeys(ctx, 'anthropic', {
        labels: ['ada', 'victor'],
        authType: 'subscription',
      }),
    ).resolves.toEqual([
      { id: 'b', label: 'ada', priority: 0 },
      { id: 'a', label: 'victor', priority: 1 },
    ]);
    expect(providerService.reorderKeys).toHaveBeenCalledWith(
      'agent-1',
      'tenant-1',
      'anthropic',
      'subscription',
      ['ada', 'victor'],
    );
  });

  it('falls back to the tenant id when the workspace has no harness yet', async () => {
    const providerService = {
      listOwnedAgentIds: jest.fn().mockResolvedValue([]),
      reorderKeys: jest.fn().mockResolvedValue([{ id: 'a', label: 'victor', priority: 0 }]),
    };
    const ctrl = controller(null, providerService);
    await ctrl.reorderConnectionKeys(ctx, 'anthropic', { labels: ['victor'] });
    expect(providerService.reorderKeys).toHaveBeenCalledWith(
      'tenant-1',
      'tenant-1',
      'anthropic',
      'subscription',
      ['victor'],
    );
  });
});
