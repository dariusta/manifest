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

  it('lists, creates, updates and deletes pools for the acting tenant', async () => {
    const view = {
      id: 'pool-1',
      provider: 'anthropic',
      name: 'team',
      mode: 'failover',
      members: ['victor'],
    };
    const pools = {
      list: jest.fn().mockResolvedValue([view]),
      create: jest.fn().mockResolvedValue(view),
      update: jest.fn().mockResolvedValue({ ...view, mode: 'cycle' }),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const ctrl = controller(pools as unknown as SubscriptionPoolService);
    await expect(ctrl.listSubscriptionPools(ctx)).resolves.toEqual({ pools: [view] });

    const body = {
      provider: 'anthropic',
      name: 'team',
      mode: 'failover' as const,
      members: ['victor'],
    };
    await expect(ctrl.createSubscriptionPool(ctx, body)).resolves.toEqual(view);
    expect(pools.create).toHaveBeenCalledWith('tenant-1', body);

    await expect(
      ctrl.updateSubscriptionPool(ctx, { id: 'pool-1' }, { mode: 'cycle' }),
    ).resolves.toMatchObject({ mode: 'cycle' });
    expect(pools.update).toHaveBeenCalledWith('tenant-1', 'pool-1', { mode: 'cycle' });

    await expect(ctrl.deleteSubscriptionPool(ctx, { id: 'pool-1' })).resolves.toEqual({
      ok: true,
    });
    expect(pools.remove).toHaveBeenCalledWith('tenant-1', 'pool-1');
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
