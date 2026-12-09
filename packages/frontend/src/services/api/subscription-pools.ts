import { fetchJson, fetchMutate } from './core.js';
import type { SubscriptionPoolMode } from '../subscription-pool.js';

/** One named pool of a provider's subscription accounts, in try order. */
export interface SubscriptionPool {
  id: string;
  provider: string;
  name: string;
  mode: SubscriptionPoolMode;
  members: string[];
}

const BASE = '/providers/subscription-pools';

export function listSubscriptionPools() {
  return fetchJson<{ pools: SubscriptionPool[] }>(BASE, undefined, { cache: false });
}

export function createSubscriptionPool(input: Omit<SubscriptionPool, 'id'>) {
  return fetchMutate<SubscriptionPool>(BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function updateSubscriptionPool(
  id: string,
  input: Partial<Pick<SubscriptionPool, 'name' | 'mode' | 'members'>>,
) {
  return fetchMutate<SubscriptionPool>(`${BASE}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function deleteSubscriptionPool(id: string) {
  return fetchMutate<{ ok: boolean }>(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
