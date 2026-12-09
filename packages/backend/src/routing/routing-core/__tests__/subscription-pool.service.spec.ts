import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { ModelRoute } from 'manifest-shared';
import type { Repository } from 'typeorm';
import type { SubscriptionPool } from '../../../entities/subscription-pool.entity';
import type { ProviderCredentialHealthService } from '../provider-credential-health.service';
import type { ProviderKeyService } from '../provider-key.service';
import { SubscriptionPoolService, canonicalProvider } from '../subscription-pool.service';

const pool = (overrides: Partial<SubscriptionPool> = {}): SubscriptionPool => ({
  id: 'pool-1',
  tenant_id: 't',
  provider: 'anthropic',
  name: 'team',
  mode: 'failover',
  members: ['victor', 'ada'],
  updated_at: '',
  ...overrides,
});

const key = (label: string, apiKey: string | null = 'k') => ({
  id: label,
  label,
  apiKey,
  priority: 0,
  region: null,
});

function service(opts?: {
  rows?: SubscriptionPool[];
  one?: SubscriptionPool | null;
  keys?: ReturnType<typeof key>[];
  exhausted?: Set<string>;
}) {
  const pools = {
    find: jest.fn().mockResolvedValue(opts?.rows ?? []),
    findOne: jest.fn().mockResolvedValue(opts?.one ?? null),
    save: jest.fn(async (row: SubscriptionPool) => row),
    create: jest.fn((row: SubscriptionPool) => row),
    remove: jest.fn(async (row: SubscriptionPool) => row),
  };
  const providerKeys = {
    getProviderKeys: jest
      .fn()
      .mockResolvedValue(opts?.keys ?? [key('victor'), key('ada'), key('lin'), key('gone', null)]),
  };
  const credentialHealth = {
    isExhausted: jest.fn((scope: { label: string }) => opts?.exhausted?.has(scope.label) ?? false),
  };
  const svc = new SubscriptionPoolService(
    pools as unknown as Repository<SubscriptionPool>,
    providerKeys as unknown as ProviderKeyService,
    credentialHealth as unknown as ProviderCredentialHealthService,
  );
  return { svc, pools, providerKeys };
}

const route = (overrides: Partial<ModelRoute> = {}): ModelRoute => ({
  provider: 'anthropic',
  authType: 'subscription',
  model: 'claude-sonnet-4',
  pool: 'pool-1',
  ...overrides,
});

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
  it('lists pools by provider then name and tolerates a non-array member column', async () => {
    const { svc } = service({
      rows: [
        pool({ id: '3', provider: 'openai', name: 'b' }),
        pool({ id: '2', name: 'zeta' }),
        pool({ id: '1', name: 'alpha', members: null as unknown as string[] }),
      ],
    });
    const pools = await svc.list('t');
    expect(pools.map((p) => `${p.provider}/${p.name}`)).toEqual([
      'anthropic/alpha',
      'anthropic/zeta',
      'openai/b',
    ]);
    expect(pools[0].members).toEqual([]);
  });

  it('creates several pools for one provider, matching member labels to connections', async () => {
    const { svc, pools } = service({ rows: [pool({ name: 'team' })] });
    const created = await svc.create('t', {
      provider: ' Anthropic ',
      name: ' night shift ',
      mode: 'cycle',
      members: ['ADA', 'victor', 'ada'],
    });
    expect(created).toMatchObject({
      provider: 'anthropic',
      name: 'night shift',
      mode: 'cycle',
      members: ['ada', 'victor'],
    });
    expect(pools.create).toHaveBeenCalledWith(expect.objectContaining({ tenant_id: 't' }));
  });

  it('rejects a duplicate name, a blank or long name, and unknown or empty members', async () => {
    const { svc } = service({ rows: [pool({ name: 'Team' })] });
    const base = { provider: 'anthropic', mode: 'failover' as const, members: ['victor'] };
    await expect(svc.create('t', { ...base, name: 'team' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(svc.create('t', { ...base, name: '  ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.create('t', { ...base, name: 'x'.repeat(81) })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.create('t', { ...base, name: 'new', members: ['nobody'] })).rejects.toThrow(
      '"nobody" is not a anthropic subscription connection',
    );
    await expect(svc.create('t', { ...base, name: 'new', members: [] })).rejects.toThrow(
      'at least one connection',
    );
    await expect(
      svc.create('t', {
        ...base,
        name: 'new',
        members: Array.from({ length: 51 }, (_, i) => `a${i}`),
      }),
    ).rejects.toThrow('at most 50');
  });

  it('updates name, mode and members, and only checks the name when it changes', async () => {
    const row = pool();
    const { svc, pools } = service({ one: row, rows: [pool({ id: 'other', name: 'busy' })] });
    await svc.update('t', 'pool-1', { name: 'TEAM' });
    expect(pools.find).not.toHaveBeenCalled();
    const updated = await svc.update('t', 'pool-1', {
      name: 'renamed',
      mode: 'cycle',
      members: ['lin'],
    });
    expect(updated).toMatchObject({ name: 'renamed', mode: 'cycle', members: ['lin'] });
    await expect(svc.update('t', 'pool-1', { name: 'busy' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    await svc.update('t', 'pool-1', {});
    expect(pools.save).toHaveBeenCalled();
  });

  it('removes a pool and refuses one that is missing', async () => {
    const { svc, pools } = service({ one: pool() });
    await svc.remove('t', 'pool-1');
    expect(pools.remove).toHaveBeenCalled();
    const missing = service();
    await expect(missing.svc.remove('t', 'nope')).rejects.toBeInstanceOf(NotFoundException);
    await expect(missing.svc.update('t', 'nope', {})).rejects.toBeInstanceOf(NotFoundException);
  });

  it('expands a pool route into member hops in failover order, live members first', async () => {
    const { svc, providerKeys } = service({
      one: pool({ members: ['Victor', 'ada', 'gone', 'missing'] }),
      exhausted: new Set(['victor']),
    });
    const routes = await svc.expandRoute({ tenantId: 't', agentId: 'a', route: route() });
    expect(routes.map((r) => r.keyLabel)).toEqual(['ada', 'victor']);
    expect(routes[0]).toEqual({
      provider: 'anthropic',
      authType: 'subscription',
      model: 'claude-sonnet-4',
      keyLabel: 'ada',
    });
    expect(providerKeys.getProviderKeys).toHaveBeenCalledWith(
      't',
      'anthropic',
      'subscription',
      'a',
    );
  });

  it('rotates the start member per request in cycle mode', async () => {
    const { svc } = service({ one: pool({ mode: 'cycle', members: ['victor', 'ada', 'lin'] }) });
    const first = await svc.expandRoute({ tenantId: 't', route: route() });
    const second = await svc.expandRoute({ tenantId: 't', route: route() });
    expect(first.map((r) => r.keyLabel)).toEqual(['victor', 'ada', 'lin']);
    expect(second.map((r) => r.keyLabel)).toEqual(['ada', 'lin', 'victor']);
  });

  it('returns nothing for a route it cannot expand', async () => {
    const { svc } = service({ one: pool() });
    expect(await svc.expandRoute({ tenantId: 't', route: route({ pool: null }) })).toEqual([]);
    expect(await svc.expandRoute({ tenantId: 't', route: route({ authType: 'api_key' }) })).toEqual(
      [],
    );
    expect(await svc.expandRoute({ tenantId: 't', route: route({ provider: 'openai' }) })).toEqual(
      [],
    );
    const missing = service();
    expect(await missing.svc.expandRoute({ tenantId: 't', route: route() })).toEqual([]);
    const empty = service({ one: pool({ mode: 'cycle', members: ['missing'] }) });
    expect(await empty.svc.expandRoute({ tenantId: 't', route: route() })).toEqual([]);
  });
});
