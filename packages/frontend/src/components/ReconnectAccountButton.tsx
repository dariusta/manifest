import { Show, type Component } from 'solid-js';
import { connectionTestResult } from '../services/connection-test-store.js';

interface Props {
  connectionId: string;
  label: string;
  busy?: boolean;
  onReconnect: (label: string) => void;
  /**
   * Render unconditionally as a "Sign in again" action that swaps this row's
   * stored credential in place (same label, so every harness keeps pointing
   * at it). Default keeps the old behavior: visible only after a connection
   * test says this account must sign in again.
   */
  always?: boolean;
  /**
   * Account the "needs attention" banner sent the user here to fix. Its row
   * renders primary and reads "Sign in again" even without a failing test.
   */
  relinkLabel?: string;
}

/**
 * Re-sign-in for one account row. The provider sign-in overwrites that row's
 * stored credential instead of allocating a new account, so harnesses using
 * this connection keep working with no re-adding. Shown only after a
 * connection test says this account must sign in again, unless `always` opts
 * into the permanent "Sign in again" affordance. It never deletes the account
 * or allocates a new one.
 */
export const ReconnectAccountButton: Component<Props> = (props) => {
  const needsReconnect = () =>
    connectionTestResult(props.connectionId)?.status === 'needs_reconnect';
  const visible = () => props.always || needsReconnect();
  const isRelinkTarget = () => props.relinkLabel !== undefined && props.relinkLabel === props.label;
  const needsAttention = () => needsReconnect() || isRelinkTarget();
  const caption = () => (needsAttention() ? 'Sign in again' : 'Replace');
  return (
    <Show when={visible()}>
      <button
        type="button"
        class={isRelinkTarget() ? 'btn btn--primary btn--sm' : 'btn btn--outline btn--sm'}
        style="flex-shrink: 0;"
        disabled={props.busy}
        aria-label={
          needsAttention() ? `Sign in again for ${props.label}` : `Replace account ${props.label}`
        }
        title="Updates the saved login for this account. Harnesses using it keep working — nothing is deleted or added."
        onClick={() => props.onReconnect(props.label)}
      >
        {caption()}
      </button>
    </Show>
  );
};
