export type SubscriptionPoolMode = 'failover' | 'cycle';

export const SUBSCRIPTION_POOL_MODES: ReadonlyArray<{
  mode: SubscriptionPoolMode;
  label: string;
  detail: string;
}> = [
  {
    mode: 'failover',
    label: 'Backups',
    detail:
      'The first account serves requests. If it fails, the next ones are tried in this order.',
  },
  {
    mode: 'cycle',
    label: 'Cycle',
    detail: 'Each new request starts on the next account, then falls back through the rest.',
  },
];

export interface PoolConnection {
  provider: string;
  label: string;
  priority: number;
  is_active: boolean;
  auth_type: string;
}

/**
 * Active subscription connections grouped by provider, priority order. Any
 * provider with at least one connection can hold pools.
 */
export function poolGroups(
  connections: PoolConnection[],
): Array<{ provider: string; connections: PoolConnection[] }> {
  const byProvider = new Map<string, PoolConnection[]>();
  for (const connection of connections) {
    if (connection.auth_type !== 'subscription' || !connection.is_active) continue;
    const key = connection.provider.toLowerCase();
    const group = byProvider.get(key) ?? [];
    group.push(connection);
    byProvider.set(key, group);
  }
  return [...byProvider.entries()]
    .map(([, group]) => ({
      provider: group[0]!.provider,
      connections: group.slice().sort((a, b) => a.priority - b.priority),
    }))
    .sort((a, b) => a.provider.localeCompare(b.provider));
}

/** Gap index for a pointer Y, using each card's vertical midpoint. */
export function dropSlotFor(clientY: number, from: number, mids: number[]): number | null {
  if (mids.length === 0) return null;
  let slot = mids.length;
  for (let i = 0; i < mids.length; i++) {
    if (clientY < mids[i]!) {
      slot = i;
      break;
    }
  }
  if (slot === from || slot === from + 1) return null;
  return slot;
}

/**
 * Drop-slot reorder used by the pool chain, matching the routing fallback list.
 * `toSlot` is the gap before that card, or `labels.length` to drop after the last.
 */
export function reorderAtSlot(
  labels: string[],
  fromIndex: number,
  toSlot: number,
): string[] | null {
  if (fromIndex < 0 || fromIndex >= labels.length || toSlot < 0 || toSlot > labels.length) {
    return null;
  }
  const insertAt = toSlot > fromIndex ? toSlot - 1 : toSlot;
  if (insertAt === fromIndex) return null;
  const next = labels.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(insertAt, 0, moved!);
  return next;
}
