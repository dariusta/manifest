import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { ReconnectAccountButton } from '../../src/components/ReconnectAccountButton';

vi.mock('../../src/services/connection-test-store.js', () => ({
  connectionTestResult: (id: string) =>
    id === 'needs-it' ? { status: 'needs_reconnect' } : id === 'ok' ? { status: 'ok' } : undefined,
}));

describe('ReconnectAccountButton', () => {
  it('reads "Sign in again" whether or not the account currently needs it', () => {
    const [connectionId, setConnectionId] = createSignal('ok');
    render(() => (
      <ReconnectAccountButton
        connectionId={connectionId()}
        label="Work"
        always
        onReconnect={vi.fn()}
      />
    ));
    expect(screen.getByRole('button', { name: 'Sign in again for Work' })).not.toBeNull();
    setConnectionId('needs-it');
    expect(screen.getByRole('button', { name: 'Sign in again for Work' })).not.toBeNull();
  });

  it('is shown even when the connection never needed a reconnect', () => {
    render(() => (
      <ReconnectAccountButton connectionId="ok" label="Work" always onReconnect={vi.fn()} />
    ));
    expect(screen.getByRole('button', { name: 'Sign in again for Work' })).not.toBeNull();
  });

  it('is shown after a test says the account must sign in again', () => {
    render(() => (
      <ReconnectAccountButton connectionId="needs-it" label="Work" onReconnect={vi.fn()} />
    ));
    expect(screen.getByRole('button', { name: 'Sign in again for Work' })).not.toBeNull();
  });

  it('is hidden for a healthy account when the view does not opt in', () => {
    render(() => <ReconnectAccountButton connectionId="ok" label="Work" onReconnect={vi.fn()} />);
    expect(screen.queryByRole('button')).toBeNull();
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
    expect(screen.getByRole('button', { name: 'Sign in again for Work' }).className).toContain(
      'btn--primary',
    );
  });

  it('leaves other accounts unhighlighted', () => {
    render(() => (
      <ReconnectAccountButton
        connectionId="ok"
        label="Personal"
        always
        relinkLabel="Work"
        onReconnect={vi.fn()}
      />
    ));
    expect(
      screen.getByRole('button', { name: 'Sign in again for Personal' }).className,
    ).not.toContain('btn--primary');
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
