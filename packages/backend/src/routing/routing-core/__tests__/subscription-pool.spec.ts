import {
  normalizeMemberLabels,
  orderPoolMembers,
  pickCycledMember,
  SUBSCRIPTION_POOL_MAX_HOPS,
  type PoolMember,
} from '../subscription-pool';

const member = (label: string, exhausted = false): PoolMember => ({ label, exhausted });

describe('pickCycledMember', () => {
  it('returns null for an empty pool', () => {
    expect(pickCycledMember([], 0)).toBeNull();
  });

  it('walks in order and skips an exhausted member when a live one remains', () => {
    const members = [member('victor', true), member('ada'), member('lin')];
    expect(pickCycledMember(members, 0)).toEqual({ label: 'ada', nextCursor: 2 });
    expect(pickCycledMember(members, 2)).toEqual({ label: 'lin', nextCursor: 0 });
  });

  it('still picks a member when every one is exhausted', () => {
    const members = [member('victor', true), member('ada', true)];
    expect(pickCycledMember(members, 1)).toEqual({ label: 'ada', nextCursor: 0 });
  });

  it('wraps a negative or non-finite cursor back into the pool', () => {
    const members = [member('victor'), member('ada')];
    expect(pickCycledMember(members, -1)).toEqual({ label: 'ada', nextCursor: 0 });
    expect(pickCycledMember(members, Number.NaN)).toEqual({ label: 'victor', nextCursor: 1 });
  });
});

describe('orderPoolMembers', () => {
  it('returns nothing for an empty pool and keeps the cursor', () => {
    expect(orderPoolMembers([], 'cycle', 3)).toEqual({ labels: [], nextCursor: 3 });
  });

  it('keeps the pool order in failover mode, with exhausted members last', () => {
    const ordered = orderPoolMembers(
      [member('victor', true), member('ada'), member('lin')],
      'failover',
      5,
    );
    expect(ordered).toEqual({ labels: ['ada', 'lin', 'victor'], nextCursor: 5 });
  });

  it('rotates to the next live member in cycle mode', () => {
    const members = [member('victor'), member('ada'), member('lin')];
    expect(orderPoolMembers(members, 'cycle', 1)).toEqual({
      labels: ['ada', 'lin', 'victor'],
      nextCursor: 2,
    });
  });

  it('caps how many members one request tries', () => {
    const members = Array.from({ length: SUBSCRIPTION_POOL_MAX_HOPS + 4 }, (_, i) =>
      member(`acct-${i}`),
    );
    expect(orderPoolMembers(members, 'failover', 0).labels).toHaveLength(
      SUBSCRIPTION_POOL_MAX_HOPS,
    );
  });
});

describe('normalizeMemberLabels', () => {
  it('trims, keeps order, and drops case-insensitive duplicates', () => {
    expect(normalizeMemberLabels([' victor ', 'Ada', 'VICTOR', 'ada'])).toEqual(['victor', 'Ada']);
  });

  it('rejects a blank label', () => {
    expect(normalizeMemberLabels(['victor', '  '])).toBeNull();
  });
});
