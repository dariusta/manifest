import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getProviders = vi.fn();
vi.mock('../../src/services/api/providers.js', () => ({
  getProviders: (...args: unknown[]) => getProviders(...args),
}));
vi.mock('../../src/components/SubscriptionPoolPanel.jsx', () => ({
  default: (props: {
    connections: unknown[];
    names: Record<string, string>;
    onChanged: () => void;
  }) => (
    <div data-testid="pool-panel">
      <span>{props.connections.length}</span>
      <span>{Object.values(props.names).join(',')}</span>
      <button type="button" onClick={() => props.onChanged()}>
        refresh pools
      </button>
    </div>
  ),
}));
vi.mock('@solidjs/meta', () => ({ Title: () => null }));
vi.mock('@solidjs/router', () => ({
  A: (props: { href: string; children: unknown }) => <a href={props.href}>{props.children}</a>,
}));

import Pool from '../../src/pages/providers/Pool.jsx';

describe('Pool page', () => {
  beforeEach(() => {
    getProviders.mockReset();
  });

  it('shows one account as poolable and an empty state only with no subscriptions', async () => {
    getProviders.mockResolvedValue({
      providers: [
        {
          provider: 'openai',
          auth_type: 'subscription',
          display_name: null,
          connection_count: 1,
          connections: [
            {
              id: '1',
              label: 'only',
              priority: 0,
              is_active: true,
              key_prefix: null,
              connected_at: '',
              models_fetched_at: null,
              cached_model_count: 0,
            },
          ],
          total_models: 0,
        },
      ],
    });
    const first = render(() => <Pool />);
    expect(await screen.findByTestId('pool-panel')).toBeTruthy();
    expect(screen.queryByText('No subscriptions yet')).toBeNull();
    first.unmount();

    getProviders.mockResolvedValue({ providers: [] });
    render(() => <Pool />);
    expect(await screen.findByText('No subscriptions yet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Connect a subscription' }).getAttribute('href')).toBe(
      '/providers/subscriptions',
    );
  });

  it('renders the fallback chain for a named custom provider and refetches', async () => {
    getProviders.mockResolvedValue({
      providers: [
        {
          provider: 'custom:abc',
          auth_type: 'subscription',
          display_name: 'Victor gateway',
          connection_count: 2,
          connections: [
            {
              id: '1',
              label: 'victor',
              priority: 1,
              is_active: true,
              key_prefix: null,
              connected_at: '',
              models_fetched_at: null,
              cached_model_count: 0,
            },
            {
              id: '2',
              label: 'ada',
              priority: 0,
              is_active: true,
              key_prefix: null,
              connected_at: '',
              models_fetched_at: null,
              cached_model_count: 0,
            },
          ],
          total_models: 0,
        },
      ],
    });
    render(() => <Pool />);
    expect(await screen.findByTestId('pool-panel')).toBeTruthy();
    expect(screen.getByText('Victor gateway')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'refresh pools' }));
    await waitFor(() => expect(getProviders).toHaveBeenCalledTimes(2));
  });

  it('shows the load error and retries', async () => {
    getProviders.mockRejectedValueOnce(new Error('providers down')).mockResolvedValueOnce({
      providers: [],
    });
    render(() => <Pool />);
    expect(await screen.findByText('providers down')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(getProviders).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('No subscriptions yet')).toBeTruthy();
  });
});
