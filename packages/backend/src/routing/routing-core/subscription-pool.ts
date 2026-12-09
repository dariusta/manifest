import type { AuthType, ModelRoute } from 'manifest-shared';

/**
 * How a provider's named subscriptions share traffic.
 *
 * `off` — always the priority-0 connection. Siblings are never touched unless
 * a route pins one by label. This is the default, on purpose.
 * `failover` — priority-0 first; on a provider error, try the others in order.
 * `cycle` — each new request starts on the next connection, then fails over
 * to the rest. A pinned label is never rotated away from.
 */
export const SUBSCRIPTION_POOL_MODES = ['off', 'failover', 'cycle'] as const;
export type SubscriptionPoolMode = (typeof SUBSCRIPTION_POOL_MODES)[number];

/**
 * Extra same-provider hops tried after the primary on one request. The pool
 * can hold many more connections than this; cycle mode is what spreads new
 * requests across the ones a single failure does not reach. A higher cap
 * turns one dead pool into a long serial wait.
 */
export const SUBSCRIPTION_POOL_MAX_BACKUPS = 16;

export function parseSubscriptionPoolMode(value: unknown): SubscriptionPoolMode | null {
  if (typeof value !== 'string') return null;
  return (SUBSCRIPTION_POOL_MODES as readonly string[]).includes(value)
    ? (value as SubscriptionPoolMode)
    : null;
}

export interface PoolMember {
  label: string;
  /** Billing-exhausted connections are tried only after live ones. */
  exhausted: boolean;
}

export interface CycledPick {
  label: string;
  nextCursor: number;
}

/**
 * Next connection for cycle mode. Skips exhausted members when any live one
 * remains, and still returns a member when every connection is exhausted so
 * the request has somewhere to go. Cursor is an index into `members`.
 */
export function pickCycledMember(members: PoolMember[], cursor: number): CycledPick | null {
  if (members.length === 0) return null;
  const start = wrapIndex(cursor, members.length);
  for (let step = 0; step < members.length; step++) {
    const index = (start + step) % members.length;
    if (!members[index].exhausted) {
      return { label: members[index].label, nextCursor: (index + 1) % members.length };
    }
  }
  return { label: members[start].label, nextCursor: (start + 1) % members.length };
}

function wrapIndex(cursor: number, length: number): number {
  if (!Number.isFinite(cursor)) return 0;
  return ((Math.trunc(cursor) % length) + length) % length;
}

function routeKey(route: ModelRoute): string {
  return [
    route.provider.toLowerCase(),
    route.authType,
    route.model,
    (route.keyLabel ?? '').trim().toLowerCase(),
  ].join('|');
}

/**
 * Same-provider subscription backups, inserted ahead of the operator's
 * cross-provider fallbacks. No-op unless the pool is on and the hop is a
 * subscription. Live connections come before exhausted ones so a spent plan
 * does not use up the hop budget. Routes already in `existing` are not repeated.
 */
export function subscriptionBackupRoutes(input: {
  provider: string;
  authType: AuthType | string;
  model: string;
  mode: SubscriptionPoolMode;
  members: PoolMember[];
  excludeLabel?: string | null;
  existing: ModelRoute[];
  limit?: number;
}): ModelRoute[] {
  if (input.mode === 'off' || input.authType !== 'subscription') return input.existing;
  const exclude = (input.excludeLabel ?? '').trim().toLowerCase();
  const limit = input.limit ?? SUBSCRIPTION_POOL_MAX_BACKUPS;
  const others = input.members.filter((member) => member.label.trim().toLowerCase() !== exclude);
  const ordered = [
    ...others.filter((member) => !member.exhausted),
    ...others.filter((member) => member.exhausted),
  ];
  const seen = new Set(input.existing.map(routeKey));
  const added: ModelRoute[] = [];
  for (const member of ordered) {
    if (added.length >= limit) break;
    const route: ModelRoute = {
      provider: input.provider,
      authType: 'subscription',
      model: input.model,
      keyLabel: member.label,
    };
    const key = routeKey(route);
    if (seen.has(key)) continue;
    seen.add(key);
    added.push(route);
  }
  return [...added, ...input.existing];
}
