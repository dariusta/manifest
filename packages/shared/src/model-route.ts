import type { AuthType } from './auth-types';

export interface ModelRoute {
  provider: string;
  authType: AuthType;
  model: string;
  keyLabel?: string | null;
  /**
   * Id of a named subscription pool. When set, the proxy expands this route
   * into one hop per pool member (in the pool's order, or rotated in cycle
   * mode) instead of using a single connection. `keyLabel` is ignored then.
   */
  pool?: string | null;
}

export function routeEquals(
  a: ModelRoute | null | undefined,
  b: ModelRoute | null | undefined,
): boolean {
  if (!a || !b) return a === b;
  return (
    a.provider.toLowerCase() === b.provider.toLowerCase() &&
    a.authType === b.authType &&
    a.model === b.model &&
    normalizeKeyLabel(a.keyLabel) === normalizeKeyLabel(b.keyLabel) &&
    normalizePool(a.pool) === normalizePool(b.pool)
  );
}

function normalizeKeyLabel(label: string | null | undefined): string | null {
  if (label === null || label === undefined) return null;
  const trimmed = label.trim();
  return trimmed === '' ? null : trimmed.toLowerCase();
}

function normalizePool(pool: string | null | undefined): string | null {
  if (pool === null || pool === undefined) return null;
  const trimmed = pool.trim();
  return trimmed === '' ? null : trimmed;
}

function isOptionalString(v: Record<string, unknown>, key: string): boolean {
  return !(key in v) || v[key] === undefined || v[key] === null || typeof v[key] === 'string';
}

export function isModelRoute(value: unknown): value is ModelRoute {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (
    typeof v.provider !== 'string' ||
    typeof v.authType !== 'string' ||
    typeof v.model !== 'string'
  )
    return false;
  return isOptionalString(v, 'keyLabel') && isOptionalString(v, 'pool');
}

export function isModelRouteArray(value: unknown): value is ModelRoute[] {
  return Array.isArray(value) && value.every(isModelRoute);
}

export interface LegacyOverrideTriple {
  model: string | null;
  provider: string | null;
  authType: AuthType | null;
}

/**
 * Build a ModelRoute from the legacy (model, provider, authType) triple.
 * Returns null if model is missing — provider/authType alone don't form a route.
 * This is lossless: every route that comes back round-trips identically through
 * routeToLegacy().
 */
export function legacyToRoute(triple: LegacyOverrideTriple): ModelRoute | null {
  if (!triple.model) return null;
  if (!triple.provider || !triple.authType) return null;
  return {
    provider: triple.provider,
    authType: triple.authType,
    model: triple.model,
  };
}

/**
 * Decompose a ModelRoute back into the legacy triple. Round-trips losslessly
 * with legacyToRoute().
 */
export function routeToLegacy(route: ModelRoute | null): LegacyOverrideTriple {
  if (!route) return { model: null, provider: null, authType: null };
  return {
    model: route.model,
    provider: route.provider,
    authType: route.authType,
  };
}
