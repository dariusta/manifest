import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchJson = vi.fn();
const fetchMutate = vi.fn();
vi.mock('../../../src/services/api/core.js', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  fetchMutate: (...args: unknown[]) => fetchMutate(...args),
}));

import {
  createSubscriptionPool,
  deleteSubscriptionPool,
  listSubscriptionPools,
  updateSubscriptionPool,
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

  it('creates, updates and deletes a pool', async () => {
    fetchMutate.mockResolvedValue({});
    const input = {
      provider: 'anthropic',
      name: 'team',
      mode: 'cycle' as const,
      members: ['victor', 'ada'],
    };
    await createSubscriptionPool(input);
    await updateSubscriptionPool('a/b', { mode: 'failover' });
    await deleteSubscriptionPool('a/b');
    expect(fetchMutate).toHaveBeenNthCalledWith(
      1,
      '/providers/subscription-pools',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(input) }),
    );
    expect(fetchMutate).toHaveBeenNthCalledWith(
      2,
      '/providers/subscription-pools/a%2Fb',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ mode: 'failover' }) }),
    );
    expect(fetchMutate).toHaveBeenNthCalledWith(3, '/providers/subscription-pools/a%2Fb', {
      method: 'DELETE',
    });
  });
});
