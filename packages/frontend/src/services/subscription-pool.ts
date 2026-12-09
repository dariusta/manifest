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

export function moveLabel(labels: string[], label: string, direction: -1 | 1): string[] | null {
  const index = labels.findIndex((item) => item.toLowerCase() === label.toLowerCase());
  const next = index + direction;
  if (index < 0 || next < 0 || next >= labels.length) return null;
  const copy = labels.slice();
  const [moved] = copy.splice(index, 1);
  copy.splice(next, 0, moved!);
  return copy;
}
