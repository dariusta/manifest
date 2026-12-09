import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolConnection } from '../../src/services/subscription-pool.js';

const listSubscriptionPools = vi.fn();
const setSubscriptionPool = vi.fn();
const reorderSubscriptionConnections = vi.fn();
const toastError = vi.fn();
const toastSuccess = vi.fn();

vi.mock('../../src/services/api/subscription-pools.js', () => ({
  listSubscriptionPools: (...args: unknown[]) => listSubscriptionPools(...args),
  setSubscriptionPool: (...args: unknown[]) => setSubscriptionPool(...args),
  reorderSubscriptionConnections: (...args: unknown[]) => reorderSubscriptionConnections(...args),
}));
vi.mock('../../src/services/toast-store.js', () => ({
  toast: {
    error: (...args: unknown[]) => toastError(...args),
    success: (...args: unknown[]) => toastSuccess(...args),
  },
}));
vi.mock('../../src/components/ProviderIcon.jsx', () => ({
  providerIcon: () => <span data-testid="provider-icon" />,
}));

import SubscriptionPoolPanel from '../../src/components/SubscriptionPoolPanel.jsx';

const connections = (): PoolConnection[] => [
  {
    provider: 'anthropic',
    label: 'victor',
    priority: 0,
    is_active: true,
    auth_type: 'subscription',
  },
  {
    provider: 'anthropic',
    label: 'ada',
    priority: 1,
    is_active: true,
    auth_type: 'subscription',
  },
];

describe('SubscriptionPoolPanel', () => {
  beforeEach(() => {
    listSubscriptionPools.mockReset();
    setSubscriptionPool.mockReset();
    reorderSubscriptionConnections.mockReset();
    toastError.mockReset();
    toastSuccess.mockReset();
    listSubscriptionPools.mockResolvedValue({
      pools: [{ provider: 'anthropic', mode: 'failover' }],
    });
    setSubscriptionPool.mockResolvedValue({ provider: 'anthropic', mode: 'cycle' });
    reorderSubscriptionConnections.mockResolvedValue([]);
  });

  it('renders nothing until a provider has two subscriptions', () => {
    render(() => (
      <SubscriptionPoolPanel
        connections={connections().slice(0, 1)}
        names={{}}
        onChanged={() => undefined}
      />
    ));
    expect(screen.queryByText('Primary')).toBeNull();
    expect(listSubscriptionPools).not.toHaveBeenCalled();
  });

  it('shows the fallback chain and saves a mode, using the provider id when unnamed', async () => {
    const onChanged = vi.fn();
    render(() => (
      <SubscriptionPoolPanel connections={connections()} names={{}} onChanged={onChanged} />
    ));
    expect(await screen.findByText('anthropic')).toBeTruthy();
    expect(screen.getByText('Primary')).toBeTruthy();
    expect(screen.getByText('Backup')).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Backups' }).getAttribute('aria-pressed')).toBe(
        'true',
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cycle' }));
    await waitFor(() => expect(setSubscriptionPool).toHaveBeenCalledWith('anthropic', 'cycle'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('reorders by moving a backup earlier in the chain', async () => {
    const onChanged = vi.fn();
    const { container } = render(() => (
      <SubscriptionPoolPanel
        connections={connections()}
        names={{ anthropic: 'Anthropic' }}
        onChanged={onChanged}
      />
    ));
    expect(await screen.findByText('Anthropic')).toBeTruthy();
    const list = container.querySelector('.fallback-list') as HTMLElement;
    fireEvent.dragStart(container.querySelectorAll('.fallback-list__card')[1]!);
    fireEvent.dragOver(list, { clientY: 1 });
    fireEvent.drop(list, { clientY: 1 });
    fireEvent.dragEnd(list);
    fireEvent.click(screen.getByRole('button', { name: 'Move ada earlier' }));

    await waitFor(() =>
      expect(reorderSubscriptionConnections).toHaveBeenCalledWith('anthropic', ['ada', 'victor']),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Pool order updated'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('still renders the chain when pool settings fail to load', async () => {
    listSubscriptionPools.mockRejectedValueOnce(new Error('404'));
    render(() => (
      <SubscriptionPoolPanel
        connections={connections()}
        names={{ anthropic: 'Anthropic' }}
        onChanged={() => undefined}
      />
    ));
    expect(await screen.findByText(/Pool settings could not be loaded/)).toBeTruthy();
    expect(screen.getByText('Primary')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Off' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('reports a save or reorder failure, including a non-Error throw', async () => {
    setSubscriptionPool.mockRejectedValueOnce(new Error('pool down')).mockRejectedValueOnce('nope');
    reorderSubscriptionConnections
      .mockRejectedValueOnce(new Error('order down'))
      .mockRejectedValueOnce('nope');
    render(() => (
      <SubscriptionPoolPanel
        connections={connections()}
        names={{ anthropic: 'Anthropic' }}
        onChanged={() => undefined}
      />
    ));
    expect(await screen.findByText('Anthropic')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Cycle' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('pool down'));
    fireEvent.click(screen.getByRole('button', { name: 'Off' }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('Could not save the subscription pool'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Move ada earlier' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('order down'));
    fireEvent.click(screen.getByRole('button', { name: 'Move ada earlier' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Could not reorder connections'));
  });
});
