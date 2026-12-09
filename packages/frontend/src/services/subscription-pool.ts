export type SubscriptionPoolMode = 'off' | 'failover' | 'cycle';

export const SUBSCRIPTION_POOL_MODES: ReadonlyArray<{
  mode: SubscriptionPoolMode;
  label: string;
  detail: string;
}> = [
  {
    mode: 'off',
    label: 'Off',
    detail: 'New requests use the first connection. Others are used only when a route names them.',
  },
  {
    mode: 'failover',
    label: 'Backups',
    detail:
      'The first connection serves requests. If it fails, the next ones are tried in this order.',
  },
  {
    mode: 'cycle',
    label: 'Cycle',
    detail: 'Each new request starts on the next connection, then falls back through the rest.',
  },
];

export interface PoolConnection {
  provider: string;
  label: string;
  priority: number;
  is_active: boolean;
  auth_type: string;
}

/** Active connections for one provider, priority order. One entry is not a pool. */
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
      provider: group[0]?.provider ?? '',
      connections: group.slice().sort((a, b) => a.priority - b.priority),
    }))
    .filter((group) => group.connections.length >= 2)
    .sort((a, b) => a.provider.localeCompare(b.provider));
}

/**
 * Drop-slot reorder used by the pool chain, matching the routing fallback list.
 * `toSlot` is the gap before that card, or `labels.length` to drop after the last.
 */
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
  if (!moved) return null;
  next.splice(insertAt, 0, moved);
  return next;
}

export function moveLabel(labels: string[], label: string, direction: -1 | 1): string[] | null {
  const index = labels.findIndex((item) => item.toLowerCase() === label.toLowerCase());
  const next = index + direction;
  if (index < 0 || next < 0 || next >= labels.length) return null;
  const copy = labels.slice();
  const [moved] = copy.splice(index, 1);
  copy.splice(next, 0, moved!);
  return copy;
}
