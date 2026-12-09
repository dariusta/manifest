import { describe, expect, it } from 'vitest';
import {
  dropSlotFor,
  moveLabel,
  poolGroups,
  reorderAtSlot,
  type PoolConnection,
} from '../../src/services/subscription-pool.js';

const connection = (overrides: Partial<PoolConnection> = {}): PoolConnection => ({
  provider: 'anthropic',
  label: 'victor',
  priority: 0,
  is_active: true,
  auth_type: 'subscription',
  ...overrides,
});

describe('poolGroups', () => {
  it('groups only active subscriptions and ignores a single connection', () => {
    expect(
      poolGroups([
        connection(),
        connection({ auth_type: 'api_key', label: 'key' }),
        connection({ is_active: false, label: 'old' }),
        connection({ provider: 'openai', label: 'only' }),
      ]),
    ).toEqual([]);
  });

  it('orders connections by priority and providers by name', () => {
    expect(
      poolGroups([
        connection({ provider: 'openai', label: 'late', priority: 1 }),
        connection({ provider: 'openai', label: 'early', priority: 0 }),
        connection({ label: 'ada', priority: 1 }),
        connection({ label: 'victor', priority: 0 }),
      ]).map((group) => [group.provider, group.connections.map((item) => item.label)]),
    ).toEqual([
      ['anthropic', ['victor', 'ada']],
      ['openai', ['early', 'late']],
    ]);
  });
});

describe('dropSlotFor', () => {
  it('picks the gap before the card under the pointer and ignores a no-op gap', () => {
    expect(dropSlotFor(1, 1, [])).toBeNull();
    expect(dropSlotFor(1, 1, [10, 50])).toBe(0);
    expect(dropSlotFor(80, 0, [10, 50])).toBe(2);
    expect(dropSlotFor(30, 0, [10, 50])).toBeNull();
  });
});

describe('reorderAtSlot', () => {
  it('moves a card into a drop gap and refuses a no-op or an out-of-range slot', () => {
    expect(reorderAtSlot(['victor', 'ada', 'lin'], 2, 0)).toEqual(['lin', 'victor', 'ada']);
    expect(reorderAtSlot(['victor', 'ada'], 0, 0)).toBeNull();
    expect(reorderAtSlot(['victor', 'ada'], 0, 1)).toBeNull();
    expect(reorderAtSlot(['victor'], 0, 4)).toBeNull();
    expect(reorderAtSlot([], 0, 0)).toBeNull();
  });
});

describe('moveLabel', () => {
  it('swaps a label and refuses a move past either end or an unknown name', () => {
    expect(moveLabel(['victor', 'ada'], 'ada', -1)).toEqual(['ada', 'victor']);
    expect(moveLabel(['victor', 'ada'], 'victor', -1)).toBeNull();
    expect(moveLabel(['victor', 'ada'], 'ada', 1)).toBeNull();
    expect(moveLabel(['victor', 'ada'], 'missing', 1)).toBeNull();
  });
});

