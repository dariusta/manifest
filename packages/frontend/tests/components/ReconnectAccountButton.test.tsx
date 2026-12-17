import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { ReconnectAccountButton } from '../../src/components/ReconnectAccountButton';

vi.mock('../../src/services/connection-test-store.js', () => ({
  connectionTestResult: (id: string) =>
    id === 'needs-it' ? { status: 'needs_reconnect' } : id === 'ok' ? { status: 'ok' } : undefined,
}));

describe('ReconnectAccountButton', () => {
  it('updates the caption when the account health changes while mounted', () => {
    const [connectionId, setConnectionId] = createSignal('ok');
    render(() => (
      <ReconnectAccountButton
        connectionId={connectionId()}
        label="Work"
        always
        onReconnect={vi.fn()}
      />
    ));
    expect(screen.getByRole('button', { name: 'Replace account Work' })).not.toBeNull();
    setConnectionId('needs-it');
    expect(screen.getByRole('button', { name: 'Sign in again for Work' })).not.toBeNull();
  });

  it('renders a Replace action even when the connection never needed a reconnect', () => {
    render(() => (
      <ReconnectAccountButton connectionId="ok" label="Work" always onReconnect={vi.fn()} />
    ));
    expect(screen.getByRole('button', { name: 'Replace account Work' })).not.toBeNull();
  });

  it('reads "Sign in again" after a test says the account must sign in again', () => {
    render(() => (
      <ReconnectAccountButton connectionId="needs-it" label="Work" always onReconnect={vi.fn()} />
    ));
    expect(screen.getByRole('button', { name: 'Sign in again for Work' })).not.toBeNull();
  });

  it('highlights the account the attention banner sent the user to fix', () => {
    render(() => (
      <ReconnectAccountButton
        connectionId="ok"
        label="Work"
        always
        relinkLabel="Work"
        onReconnect={vi.fn()}
      />
    ));
    const button = screen.getByRole('button', { name: 'Sign in again for Work' });
    expect(button.className).toContain('btn--primary');
  });

  it('leaves other accounts as a plain Replace action', () => {
    render(() => (
      <ReconnectAccountButton
        connectionId="ok"
        label="Personal"
        always
        relinkLabel="Work"
        onReconnect={vi.fn()}
      />
    ));
    expect(screen.getByRole('button', { name: 'Replace account Personal' })).not.toBeNull();
  });

  it('disables the button while the parent view is busy', () => {
    render(() => (
      <ReconnectAccountButton connectionId="needs-it" label="Work" busy onReconnect={vi.fn()} />
    ));
    expect(
      (screen.getByRole('button', { name: 'Sign in again for Work' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('starts a reconnect for the named account', () => {
    const onReconnect = vi.fn();
    render(() => (
      <ReconnectAccountButton connectionId="needs-it" label="Work" onReconnect={onReconnect} />
    ));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again for Work' }));
    expect(onReconnect).toHaveBeenCalledWith('Work');
  });
});
