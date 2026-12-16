import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Modal from '../../src/pages/providers/DisconnectBlockedModal.js';
import type { ConnectionUsage } from '../../src/services/api.js';

const api = vi.hoisted(() => ({
  getAvailableModels: vi.fn(), getProviders: vi.fn(), getEnabledProviders: vi.fn(),
  overrideTier: vi.fn(), overrideSpecificity: vi.fn(), overrideHeaderTier: vi.fn(),
  setFallbacks: vi.fn(), setSpecificityFallbacks: vi.fn(), setHeaderTierFallbacks: vi.fn(),
}));
vi.mock('../../src/services/api.js', () => api);

const old = { provider: 'anthropic', authType: 'subscription', keyLabel: 'Old', model: 'claude' } as const;
const usage: ConnectionUsage = {
  agentId: 'agent-id', agentName: 'my-agent', displayName: 'My Harness', surface: 'tier',
  slotId: 'default', name: 'default', model: old.model, position: 'primary',
  overrideRoute: old, fallbackRoutes: [],
};

function mount(overrides: Partial<Parameters<typeof Modal>[0]> = {}) {
  const props = {
    connection: { provider: 'anthropic', authType: 'subscription' as const, label: 'Old' },
    usages: [usage], loading: false, error: null, deleting: false,
    onClose: vi.fn(), onSwapped: vi.fn(), onRetryLoad: vi.fn(), onRetryDelete: vi.fn(), ...overrides,
  };
  render(() => <Modal {...props} />);
  return props;
}

async function swap() {
  await screen.findByRole('option', { name: /Backup/ });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Swap' }));
}

describe('DisconnectBlockedModal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
    HTMLDialogElement.prototype.close ??= function () { this.open = false; };
    api.getAvailableModels.mockResolvedValue([{ provider: 'anthropic', auth_type: 'subscription', model_name: 'claude' }]);
    api.getProviders.mockResolvedValue(['Old', 'Backup', 'Disabled'].map((label) => ({
      id: label, label, provider: 'anthropic', auth_type: 'subscription', is_active: true,
    })));
    api.getEnabledProviders.mockResolvedValue({ enabled: ['Old', 'Backup'] });
  });

  it('can keep the same model on another enabled subscription', async () => {
    const props = mount();
    expect(screen.getByText('My Harness')).toBeTruthy();
    expect(screen.getByText(/Primary: claude/)).toBeTruthy();
    await swap();
    expect(screen.queryByRole('option', { name: /Old|Disabled/ })).toBeNull();
    expect(api.overrideTier).toHaveBeenCalledWith('my-agent', 'default', 'claude', 'anthropic', 'subscription', 'Backup');
    await waitFor(() => expect(props.onSwapped).toHaveBeenCalled());
    expect(props.onRetryDelete).not.toHaveBeenCalled();
  });

  it('replaces only the selected fallback and uses the header rule id', async () => {
    const other = { ...old, model: 'other' };
    mount({ usages: [{ ...usage, surface: 'header', slotId: 'header-id', position: 'fallback 2', fallbackRoutes: [other, old] }] });
    await swap();
    expect(api.setHeaderTierFallbacks).toHaveBeenCalledWith('my-agent', 'header-id', ['other', 'claude'], [other, { ...old, keyLabel: 'Backup' }]);
  });

  it('keeps errors visible and does not refresh after a failed swap', async () => {
    api.overrideTier.mockRejectedValue(new Error('Routing rejected'));
    const props = mount();
    await swap();
    expect((await screen.findByRole('alert')).textContent).toBe('Routing rejected');
    expect(props.onSwapped).not.toHaveBeenCalled();
  });

  it('requires an explicit delete after routing is clear', () => {
    const props = mount({ usages: [] });
    expect(props.onRetryDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete connection' }));
    expect(props.onRetryDelete).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('blocks deletion when usage lookup fails and offers retry', () => {
    const props = mount({ usages: [], error: 'Lookup failed' });
    expect((screen.getByRole('button', { name: 'Delete connection' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(props.onRetryLoad).toHaveBeenCalledOnce();
  });
});
