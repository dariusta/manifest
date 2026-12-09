import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchJson = vi.fn();
const fetchMutate = vi.fn();
vi.mock('../../../src/services/api/core.js', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  fetchMutate: (...args: unknown[]) => fetchMutate(...args),
}));

import {
  listSubscriptionPools,
  reorderSubscriptionConnections,
  setSubscriptionPool,
} from '../../../src/services/api/subscription-pools.js';

describe('subscription pool API', () => {
  beforeEach(() => {
    fetchJson.mockReset();
    fetchMutate.mockReset();
  });

  it('reads pools without using the GET cache', async () => {
    fetchJson.mockResolvedValue({ pools: [] });
    await expect(listSubscriptionPools()).resolves.toEqual({ pools: [] });
    expect(fetchJson).toHaveBeenCalledWith('/providers/subscription-pools', undefined, {
      cache: false,
    });
  });

  it('saves a mode and an order for one provider', async () => {
    fetchMutate.mockResolvedValue({ provider: 'anthropic', mode: 'cycle' });
    await setSubscriptionPool('anthropic/extra', 'cycle');
    await reorderSubscriptionConnections('anthropic', ['victor', 'ada']);
    expect(fetchMutate).toHaveBeenNthCalledWith(
      1,
      '/providers/anthropic%2Fextra/subscription-pool',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ mode: 'cycle' }) }),
    );
    expect(fetchMutate).toHaveBeenNthCalledWith(
      2,
      '/providers/anthropic/keys/order',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ labels: ['victor', 'ada'], authType: 'subscription' }),
      }),
    );
  });
});
