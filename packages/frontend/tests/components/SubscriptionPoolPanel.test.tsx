import { fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolConnection } from '../../src/services/subscription-pool.js';
import type { SubscriptionPool } from '../../src/services/api/subscription-pools.js';

const listSubscriptionPools = vi.fn();
const createSubscriptionPool = vi.fn();
const updateSubscriptionPool = vi.fn();
const deleteSubscriptionPool = vi.fn();
const toastError = vi.fn();
const toastSuccess = vi.fn();

vi.mock('../../src/services/api/subscription-pools.js', () => ({
  listSubscriptionPools: (...args: unknown[]) => listSubscriptionPools(...args),
  createSubscriptionPool: (...args: unknown[]) => createSubscriptionPool(...args),
  updateSubscriptionPool: (...args: unknown[]) => updateSubscriptionPool(...args),
  deleteSubscriptionPool: (...args: unknown[]) => deleteSubscriptionPool(...args),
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

const connection = (label: string, priority: number): PoolConnection => ({
  provider: 'anthropic',
  label,
  priority,
  is_active: true,
  auth_type: 'subscription',
});
const connections = () => [connection('victor', 0), connection('ada', 1), connection('lin', 2)];

const pool = (overrides: Partial<SubscriptionPool> = {}): SubscriptionPool => ({
  id: 'pool-1',
  provider: 'anthropic',
  name: 'team',
  mode: 'failover',
  members: ['victor', 'ada'],
  ...overrides,
});

// jsdom drag events carry no pointer position, so dispatch mouse events that do.
const dragAt = (target: Element, type: 'dragover' | 'drop', clientY: number) =>
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, clientY }));

const renderPanel = (onChanged = vi.fn()) =>
  render(() => (
    <SubscriptionPoolPanel
      connections={connections()}
      names={{ anthropic: 'Anthropic' }}
      onChanged={onChanged}
    />
  ));

describe('SubscriptionPoolPanel', () => {
  beforeEach(() => {
    for (const fn of [
      listSubscriptionPools,
      createSubscriptionPool,
      updateSubscriptionPool,
      deleteSubscriptionPool,
      toastError,
      toastSuccess,
    ]) {
      fn.mockReset();
    }
    listSubscriptionPools.mockResolvedValue({
      pools: [
        pool(),
        pool({ id: 'pool-2', name: 'night', mode: 'cycle', members: ['lin', 'gone'] }),
      ],
    });
    createSubscriptionPool.mockResolvedValue(pool({ id: 'pool-3' }));
    updateSubscriptionPool.mockResolvedValue(pool());
    deleteSubscriptionPool.mockResolvedValue({ ok: true });
  });

  it('renders nothing without subscription connections', () => {
    render(() => (
      <SubscriptionPoolPanel connections={[]} names={{}} onChanged={() => undefined} />
    ));
    expect(screen.queryByText('New pool')).toBeNull();
    expect(listSubscriptionPools).not.toHaveBeenCalled();
  });

  it('shows several pools for one provider, each as its own chain', async () => {
    renderPanel();
    const team = await screen.findByLabelText('team pool');
    const night = screen.getByLabelText('night pool');
    expect(within(team).getByText('Primary')).toBeTruthy();
    expect(within(team).getByText('Backup')).toBeTruthy();
    expect(within(night).getByText('Disconnected')).toBeTruthy();
    expect(
      within(night).getByRole('button', { name: 'Cycle' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('shows an empty note for a provider with no pools, using the provider id when unnamed', async () => {
    listSubscriptionPools.mockResolvedValue({ pools: [] });
    render(() => (
      <SubscriptionPoolPanel connections={connections()} names={{}} onChanged={() => undefined} />
    ));
    expect(await screen.findByText(/No pools yet/)).toBeTruthy();
    expect(screen.getByText('anthropic')).toBeTruthy();
  });

  it('creates a pool from the chosen accounts', async () => {
    listSubscriptionPools.mockResolvedValue({ pools: [] });
    const onChanged = vi.fn();
    renderPanel(onChanged);
    fireEvent.click(await screen.findByRole('button', { name: 'New pool' }));
    const form = screen.getByLabelText('New Anthropic pool');
    const name = within(form).getByPlaceholderText('For example: team') as HTMLInputElement;
    expect(name.value).toBe('Main');
    fireEvent.input(name, { target: { value: ' team ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Cycle' }));
    fireEvent.click(within(form).getByLabelText('victor'));
    fireEvent.click(within(form).getByLabelText('victor'));
    fireEvent.click(within(form).getByLabelText('ada'));
    fireEvent.click(within(form).getByRole('button', { name: 'Create pool' }));

    await waitFor(() =>
      expect(createSubscriptionPool).toHaveBeenCalledWith({
        provider: 'anthropic',
        name: 'team',
        mode: 'cycle',
        members: ['lin', 'victor'],
      }),
    );
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Pool "team" created'));
    expect(onChanged).toHaveBeenCalled();
    expect(screen.queryByLabelText('New Anthropic pool')).toBeNull();
  });

  it('starts a later pool unnamed, can cancel, and keeps the form when create fails', async () => {
    createSubscriptionPool
      .mockRejectedValueOnce(new Error('name taken'))
      .mockRejectedValueOnce('x');
    renderPanel();
    await screen.findByLabelText('team pool');
    fireEvent.click(screen.getByRole('button', { name: 'New pool' }));
    const form = screen.getByLabelText('New Anthropic pool');
    const name = within(form).getByPlaceholderText('For example: team') as HTMLInputElement;
    expect(name.value).toBe('');
    const create = within(form).getByRole('button', { name: 'Create pool' }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.input(name, { target: { value: 'team' } });
    fireEvent.click(create);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('name taken'));
    fireEvent.click(create);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Could not create the pool'));
    expect(screen.getByLabelText('New Anthropic pool')).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('New Anthropic pool')).toBeNull();
  });

  it('renames, changes mode, adds, removes and reorders accounts in one pool', async () => {
    renderPanel();
    const team = await screen.findByLabelText('team pool');

    const rename = within(team).getByLabelText('Rename team') as HTMLInputElement;
    fireEvent.change(rename, { target: { value: '  ' } });
    expect(rename.value).toBe('team');
    fireEvent.change(rename, { target: { value: 'crew' } });
    await waitFor(() =>
      expect(updateSubscriptionPool).toHaveBeenLastCalledWith('pool-1', { name: 'crew' }),
    );

    await waitFor(() => expect(rename.disabled).toBe(false));
    fireEvent.click(within(team).getByRole('button', { name: 'Backups' }));
    fireEvent.click(within(team).getByRole('button', { name: 'Cycle' }));
    await waitFor(() =>
      expect(updateSubscriptionPool).toHaveBeenLastCalledWith('pool-1', { mode: 'cycle' }),
    );

    await waitFor(() => expect(rename.disabled).toBe(false));
    const add = within(team).getByLabelText('Add an account to team') as HTMLSelectElement;
    fireEvent.change(add, { target: { value: '' } });
    fireEvent.change(add, { target: { value: 'lin' } });
    await waitFor(() =>
      expect(updateSubscriptionPool).toHaveBeenLastCalledWith('pool-1', {
        members: ['victor', 'ada', 'lin'],
      }),
    );

    await waitFor(() => expect(rename.disabled).toBe(false));
    fireEvent.click(within(team).getByRole('button', { name: 'Remove ada from team' }));
    await waitFor(() =>
      expect(updateSubscriptionPool).toHaveBeenLastCalledWith('pool-1', { members: ['victor'] }),
    );

    await waitFor(() => expect(rename.disabled).toBe(false));
    fireEvent.click(within(team).getByRole('button', { name: 'Move ada earlier in team' }));
    await waitFor(() =>
      expect(updateSubscriptionPool).toHaveBeenLastCalledWith('pool-1', {
        members: ['ada', 'victor'],
      }),
    );
  });

  it('reorders by drag and drop within a pool only', async () => {
    renderPanel();
    const team = await screen.findByLabelText('team pool');
    const night = screen.getByLabelText('night pool');
    const teamList = team.querySelector('.fallback-list') as HTMLElement;
    const nightList = night.querySelector('.fallback-list') as HTMLElement;

    dragAt(teamList, 'dragover', 1);
    fireEvent.dragStart(team.querySelectorAll('.fallback-list__card')[1]!);
    dragAt(nightList, 'dragover', 1);
    dragAt(nightList, 'drop', 1);
    expect(updateSubscriptionPool).not.toHaveBeenCalled();

    fireEvent.dragStart(team.querySelectorAll('.fallback-list__card')[1]!);
    dragAt(teamList, 'dragover', 1);
    dragAt(teamList, 'drop', 1);
    await waitFor(() =>
      expect(updateSubscriptionPool).toHaveBeenCalledWith('pool-1', {
        members: ['ada', 'victor'],
      }),
    );

    await waitFor(() =>
      expect(
        (team.querySelectorAll('.fallback-list__card')[0] as HTMLElement).draggable,
      ).toBe(true),
    );
    fireEvent.dragStart(team.querySelectorAll('.fallback-list__card')[0]!);
    dragAt(teamList, 'drop', 15);
    fireEvent.dragEnd(teamList);
    expect(updateSubscriptionPool).toHaveBeenCalledTimes(1);
  });

  it('asks before deleting a pool and reports failures', async () => {
    updateSubscriptionPool.mockRejectedValueOnce(new Error('no'));
    deleteSubscriptionPool.mockRejectedValueOnce('x');
    renderPanel();
    const team = await screen.findByLabelText('team pool');

    fireEvent.click(within(team).getByRole('button', { name: 'Cycle' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('no'));

    fireEvent.click(within(team).getByRole('button', { name: 'Delete' }));
    expect(deleteSubscriptionPool).not.toHaveBeenCalled();
    fireEvent.click(within(team).getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Could not delete the pool'));

    fireEvent.click(within(team).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(team).getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(deleteSubscriptionPool).toHaveBeenLastCalledWith('pool-1'));
  });

  it('still renders accounts when pools fail to load', async () => {
    listSubscriptionPools.mockRejectedValueOnce(new Error('404'));
    renderPanel();
    expect(await screen.findByText(/Pools could not be loaded/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New pool' })).toBeTruthy();
  });
});
