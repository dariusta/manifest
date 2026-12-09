import { fetchJson, fetchMutate } from './core.js';
import type { SubscriptionPoolMode } from '../subscription-pool.js';

export interface SubscriptionPoolSetting {
  provider: string;
  mode: SubscriptionPoolMode;
}

export function listSubscriptionPools() {
  return fetchJson<{ pools: SubscriptionPoolSetting[] }>(
    '/providers/subscription-pools',
    undefined,
    {
      cache: false,
    },
  );
}

export function setSubscriptionPool(provider: string, mode: SubscriptionPoolMode) {
  return fetchMutate<SubscriptionPoolSetting>(
    `/providers/${encodeURIComponent(provider)}/subscription-pool`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    },
  );
}

export function reorderSubscriptionConnections(provider: string, labels: string[]) {
  return fetchMutate<Array<{ id: string; label: string; priority: number }>>(
    `/providers/${encodeURIComponent(provider)}/keys/order`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ labels, authType: 'subscription' }),
    },
  );
}
