import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { SubscriptionPool } from '../../../entities/subscription-pool.entity';
import type { ProviderCredentialHealthService } from '../provider-credential-health.service';
import type { ProviderKeyService } from '../provider-key.service';
import { SubscriptionPoolService, canonicalProvider } from '../subscription-pool.service';

function service(opts?: {
  row?: SubscriptionPool | null;
  rows?: SubscriptionPool[];
  keys?: Array<{ label: string; apiKey: string | null; priority: number }>;
  exhausted?: Set<string>;
}) {
  const stored = opts?.row ?? null;
  const pools = {
    find: jest.fn().mockResolvedValue(opts?.rows ?? []),
    findOne: jest.fn().mockResolvedValue(stored),
    save: jest.fn(async (row: SubscriptionPool) => row),
    create: jest.fn((row: SubscriptionPool) => row),
  };
  const providerKeys = {
    getProviderKeys: jest.fn().mockResolvedValue(
      opts?.keys ?? [
        { id: '1', label: 'victor', apiKey: 'k1', priority: 0, region: null },
        { id: '2', label: 'ada', apiKey: 'k2', priority: 1, region: null },
        { id: '3', label: '   ', apiKey: 'k3', priority: 2, region: null },
        { id: '4', label: 'blank-key', apiKey: null, priority: 3, region: null },
      ],
    ),
  };
  const credentialHealth = {
    isExhausted: jest.fn((scope: { label: string }) => opts?.exhausted?.has(scope.label) ?? false),
  };
  const svc = new SubscriptionPoolService(
    pools as unknown as Repository<SubscriptionPool>,
    providerKeys as unknown as ProviderKeyService,
    credentialHealth as unknown as ProviderCredentialHealthService,
  );
  return { svc, pools, providerKeys, credentialHealth };
}

describe('canonicalProvider', () => {
  it('trims and lowercases a provider id', () => {
    expect(canonicalProvider('  Anthropic ')).toBe('anthropic');
  });

  it('rejects an empty or over-long id', () => {
    expect(() => canonicalProvider('   ')).toThrow(NotFoundException);
    expect(() => canonicalProvider('a'.repeat(81))).toThrow(NotFoundException);
  });
});

describe('SubscriptionPoolService', () => {
  it('lists saved policies in provider order', async () => {
    const { svc } = service({
      rows: [
        { id: '2', tenant_id: 't', provider: 'openai', mode: 'cycle', updated_at: '' },
        { id: '1', tenant_id: 't', provider: 'anthropic', mode: 'failover', updated_at: '' },
      ],
    });
    await expect(svc.list('t')).resolves.toEqual([
      { provider: 'anthropic', mode: 'failover' },
      { provider: 'openai', mode: 'cycle' },
    ]);
  });

  it('treats a missing row as off and reads a saved mode', async () => {
    const missing = service();
    await expect(missing.svc.getMode('t', 'Anthropic')).resolves.toBe('off');
    expect(missing.pools.findOne).toHaveBeenCalledWith({
      where: { tenant_id: 't', provider: 'anthropic' },
    });

    const saved = service({
      row: { id: '1', tenant_id: 't', provider: 'anthropic', mode: 'failover', updated_at: '' },
    });
    await expect(saved.svc.getMode('t', 'anthropic')).resolves.toBe('failover');
  });

  it('creates a row, then updates it in place', async () => {
    const created = service();
    const first = await created.svc.setMode('t', ' Anthropic ', 'cycle');
    expect(first).toEqual({ provider: 'anthropic', mode: 'cycle' });
    expect(created.pools.create).toHaveBeenCalledWith(
      expect.objectContaining({ tenant_id: 't', provider: 'anthropic', mode: 'cycle' }),
    );

    const existing = {
      id: '1',
      tenant_id: 't',
      provider: 'anthropic',
      mode: 'cycle' as const,
      updated_at: '2026-01-01T00:00:00.000Z',
    };
    const updating = service({ row: existing });
    await expect(updating.svc.setMode('t', 'anthropic', 'off')).resolves.toEqual({
      provider: 'anthropic',
      mode: 'off',
    });
    expect(existing.mode).toBe('off');
    expect(updating.pools.save).toHaveBeenCalledWith(existing);
  });

  it('does not cycle a pinned route, an api-key hop, or a pool that is not in cycle mode', async () => {
    const { svc, providerKeys } = service({
      row: { id: '1', tenant_id: 't', provider: 'anthropic', mode: 'cycle', updated_at: '' },
    });
    await expect(
      svc.cycledLabel({
        tenantId: 't',
        provider: 'anthropic',
        authType: 'subscription',
        pinnedLabel: 'victor',
      }),
    ).resolves.toBeUndefined();
    await expect(
      svc.cycledLabel({ tenantId: 't', provider: 'anthropic', authType: 'api_key' }),
    ).resolves.toBeUndefined();

    const failover = service({
      row: { id: '1', tenant_id: 't', provider: 'anthropic', mode: 'failover', updated_at: '' },
    });
    await expect(
      failover.svc.cycledLabel({
        tenantId: 't',
        provider: 'anthropic',
        authType: 'subscription',
      }),
    ).resolves.toBeUndefined();
    expect(providerKeys.getProviderKeys).not.toHaveBeenCalled();
  });

  it('rotates the primary across live connections and skips a pool with no usable key', async () => {
    const { svc } = service({
      row: { id: '1', tenant_id: 't', provider: 'anthropic', mode: 'cycle', updated_at: '' },
      exhausted: new Set(['victor']),
    });
    await expect(
      svc.cycledLabel({
        tenantId: 't',
        provider: 'anthropic',
        authType: 'subscription',
        agentId: 'a',
      }),
    ).resolves.toBe('ada');
    await expect(
      svc.cycledLabel({
        tenantId: 't',
        provider: 'anthropic',
        authType: 'subscription',
        agentId: 'a',
      }),
    ).resolves.toBe('ada');

    const empty = service({
      row: { id: '1', tenant_id: 't', provider: 'anthropic', mode: 'cycle', updated_at: '' },
      keys: [{ label: '   ', apiKey: 'x', priority: 0 }],
    });
    await expect(
      empty.svc.cycledLabel({ tenantId: 't', provider: 'anthropic', authType: 'subscription' }),
    ).resolves.toBeUndefined();
  });

  it('prepends sibling subscriptions only when the pool is on', async () => {
    const existing = [{ provider: 'openai', authType: 'api_key' as const, model: 'gpt-5.5' }];
    const off = service();
    await expect(
      off.svc.withBackups({
        tenantId: 't',
        provider: 'anthropic',
        authType: 'api_key',
        model: 'claude-sonnet-4',
        existing,
      }),
    ).resolves.toBe(existing);
    await expect(
      off.svc.withBackups({
        tenantId: 't',
        provider: 'anthropic',
        authType: 'subscription',
        model: 'claude-sonnet-4',
        existing,
      }),
    ).resolves.toBe(existing);

    const on = service({
      row: { id: '1', tenant_id: 't', provider: 'anthropic', mode: 'failover', updated_at: '' },
      exhausted: new Set(['ada']),
    });
    const routes = await on.svc.withBackups({
      tenantId: 't',
      agentId: 'a',
      provider: 'anthropic',
      authType: 'subscription',
      model: 'claude-sonnet-4',
      excludeLabel: 'victor',
      existing,
    });
    expect(routes.map((route) => route.keyLabel)).toEqual(['ada', undefined]);
    expect(on.providerKeys.getProviderKeys).toHaveBeenCalledWith(
      't',
      'anthropic',
      'subscription',
      'a',
    );
  });

  it('rejects an unknown mode at the HTTP boundary', () => {
    const { svc } = service();
    expect(svc.requireMode('cycle')).toBe('cycle');
    expect(() => svc.requireMode('spin')).toThrow(BadRequestException);
  });
});
