/**
 * How a named pool shares traffic among its member connections.
 *
 * `failover` — the first member serves the request; on a provider error the
 * next members are tried in the pool's order.
 * `cycle` — each new request starts on the next member, then fails over
 * through the rest in order.
 */
export const SUBSCRIPTION_POOL_MODES = ['failover', 'cycle'] as const;
export type SubscriptionPoolMode = (typeof SUBSCRIPTION_POOL_MODES)[number];

/**
 * Most members one pool route can expand into: the serving member plus the
 * backups tried after it. A larger pool still spreads load in cycle mode; it
 * just never turns one dead pool into a long serial wait.
 */
export const SUBSCRIPTION_POOL_MAX_HOPS = 17;

/** Most member connections one pool may list. */
export const SUBSCRIPTION_POOL_MAX_MEMBERS = 50;

export const SUBSCRIPTION_POOL_NAME_MAX_LENGTH = 80;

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
 * Next member for cycle mode. Skips exhausted members when any live one
 * remains, and still returns a member when every one is exhausted so the
 * request has somewhere to go. Cursor is an index into `members`.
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

export interface OrderedPool {
  labels: string[];
  /** Cursor to store for the next request; unchanged in failover mode. */
  nextCursor: number;
}

/**
 * The order one request tries a pool's members in. Failover keeps the pool's
 * order; cycle rotates it to start on the next live member. Either way, live
 * members come before billing-exhausted ones and the list is capped at
 * {@link SUBSCRIPTION_POOL_MAX_HOPS}.
 */
export function orderPoolMembers(
  members: PoolMember[],
  mode: SubscriptionPoolMode,
  cursor: number,
): OrderedPool {
  if (members.length === 0) return { labels: [], nextCursor: cursor };
  let rotated = members;
  let nextCursor = cursor;
  if (mode === 'cycle') {
    const pick = pickCycledMember(members, cursor)!;
    const start = members.findIndex((member) => member.label === pick.label);
    rotated = [...members.slice(start), ...members.slice(0, start)];
    nextCursor = pick.nextCursor;
  }
  const ordered = [
    ...rotated.filter((member) => !member.exhausted),
    ...rotated.filter((member) => member.exhausted),
  ];
  return {
    labels: ordered.slice(0, SUBSCRIPTION_POOL_MAX_HOPS).map((member) => member.label),
    nextCursor,
  };
}

/**
 * Trimmed, de-duplicated (case-insensitively) member labels in the caller's
 * order. Returns null if any label is blank.
 */
export function normalizeMemberLabels(labels: readonly string[]): string[] | null {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of labels) {
    const label = raw.trim();
    if (label === '') return null;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(label);
  }
  return result;
}
