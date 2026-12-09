import type { ModelRoute } from 'manifest-shared';
import {
  parseSubscriptionPoolMode,
  pickCycledMember,
  subscriptionBackupRoutes,
  SUBSCRIPTION_POOL_MAX_BACKUPS,
  type PoolMember,
} from '../subscription-pool';

const member = (label: string, exhausted = false): PoolMember => ({ label, exhausted });

describe('parseSubscriptionPoolMode', () => {
  it('accepts the three modes and rejects anything else', () => {
    expect(parseSubscriptionPoolMode('off')).toBe('off');
    expect(parseSubscriptionPoolMode('failover')).toBe('failover');
    expect(parseSubscriptionPoolMode('cycle')).toBe('cycle');
    expect(parseSubscriptionPoolMode('round-robin')).toBeNull();
    expect(parseSubscriptionPoolMode(1)).toBeNull();
    expect(parseSubscriptionPoolMode(null)).toBeNull();
  });
});

describe('pickCycledMember', () => {
  it('returns null for an empty pool', () => {
    expect(pickCycledMember([], 0)).toBeNull();
  });

  it('walks in order and skips an exhausted connection when a live one remains', () => {
    const members = [member('victor', true), member('ada'), member('lin')];
    expect(pickCycledMember(members, 0)).toEqual({ label: 'ada', nextCursor: 2 });
    expect(pickCycledMember(members, 2)).toEqual({ label: 'lin', nextCursor: 0 });
  });

  it('still picks a connection when every one is exhausted', () => {
    const members = [member('victor', true), member('ada', true)];
    expect(pickCycledMember(members, 1)).toEqual({ label: 'ada', nextCursor: 0 });
  });

  it('wraps a negative or non-finite cursor back into the pool', () => {
    const members = [member('victor'), member('ada')];
    expect(pickCycledMember(members, -1)).toEqual({ label: 'ada', nextCursor: 0 });
    expect(pickCycledMember(members, Number.NaN)).toEqual({ label: 'victor', nextCursor: 1 });
  });
});

describe('subscriptionBackupRoutes', () => {
  const existing: ModelRoute[] = [
    { provider: 'openai', authType: 'api_key', model: 'gpt-5.5', keyLabel: 'work' },
  ];

  it('leaves the chain alone when the pool is off or the hop is not a subscription', () => {
    const members = [member('victor'), member('ada')];
    expect(
      subscriptionBackupRoutes({
        provider: 'anthropic',
        authType: 'subscription',
        model: 'claude-sonnet-4',
        mode: 'off',
        members,
        existing,
      }),
    ).toBe(existing);
    expect(
      subscriptionBackupRoutes({
        provider: 'anthropic',
        authType: 'api_key',
        model: 'claude-sonnet-4',
        mode: 'failover',
        members,
        existing,
      }),
    ).toBe(existing);
  });

  it('inserts live siblings before exhausted ones and keeps configured fallbacks after', () => {
    const routes = subscriptionBackupRoutes({
      provider: 'anthropic',
      authType: 'subscription',
      model: 'claude-sonnet-4',
      mode: 'cycle',
      members: [member('victor'), member('spent', true), member('ada')],
      excludeLabel: ' victor ',
      existing,
    });
    expect(routes.map((route) => route.keyLabel)).toEqual(['ada', 'spent', 'work']);
    expect(routes[0]).toEqual({
      provider: 'anthropic',
      authType: 'subscription',
      model: 'claude-sonnet-4',
      keyLabel: 'ada',
    });
  });

  it('does not repeat a sibling the operator already configured, and stops at the hop cap', () => {
    const already: ModelRoute[] = [
      {
        provider: 'anthropic',
        authType: 'subscription',
        model: 'claude-sonnet-4',
        keyLabel: 'ada',
      },
    ];
    const members = Array.from({ length: SUBSCRIPTION_POOL_MAX_BACKUPS + 3 }, (_, index) =>
      member(`acct-${index}`),
    );
    const routes = subscriptionBackupRoutes({
      provider: 'Anthropic',
      authType: 'subscription',
      model: 'claude-sonnet-4',
      mode: 'failover',
      members: [member('ada'), ...members],
      excludeLabel: null,
      existing: already,
      limit: 2,
    });
    expect(routes.map((route) => route.keyLabel)).toEqual(['acct-0', 'acct-1', 'ada']);
  });
});
