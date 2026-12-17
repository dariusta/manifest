import { For, Show, type Component } from 'solid-js';
import type { ConnectionTestResult, TenantProviderConnection } from '../services/api/providers.js';
import {
  connectionTestResult,
  isConnectionTestRunning,
  runConnectionTest,
} from '../services/connection-test-store.js';
import '../styles/subscription-health.css';

export interface SubscriptionIssue {
  status: 'needs_reconnect';
  message: string;
}

/**
 * Attention-only classification: the banner shows an account only when its
 * saved login was rejected and the operator must sign in again. Quota,
 * rate limits, provider hiccups, and every other failure stay quiet.
 */
export function subscriptionIssue(
  connection: TenantProviderConnection,
  result?: ConnectionTestResult,
): SubscriptionIssue | undefined {
  if (!connection.is_active || connection.shared) return;
  if (result?.status !== 'needs_reconnect') return;
  return {
    status: 'needs_reconnect',
    message: 'The saved login no longer works. Sign in again — this account stays in place.',
  };
}

interface ConnectionRow {
  connection: TenantProviderConnection;
  provider: string;
  name: string;
}

interface Props {
  rows: ConnectionRow[];
  health: Map<string, ConnectionTestResult>;
  canManage: boolean;
  onManage: (provider: string, result?: ConnectionTestResult, accountLabel?: string) => void;
}

const SubscriptionHealthBanner: Component<Props> = (props) => {
  const issues = () =>
    props.rows.flatMap((row) => {
      const result = connectionTestResult(row.connection.id, props.health.get(row.connection.id));
      const issue = subscriptionIssue(row.connection, result);
      return issue ? [{ ...row, issue, result }] : [];
    });

  return (
    <Show when={issues().length > 0}>
      <section class="subscription-health" role="alert" aria-labelledby="subscription-health-title">
        <div class="subscription-health__heading">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="m12 3 10 18H2L12 3Z"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linejoin="round"
            />
            <path
              d="M12 9v5m0 3v.01"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            />
          </svg>
          <h2 id="subscription-health-title">
            {issues().length === 1
              ? '1 subscription needs attention'
              : `${issues().length} subscriptions need attention`}
          </h2>
        </div>
        <ul class="subscription-health__list">
          <For each={issues()}>
            {(row) => (
              <li class="subscription-health__item">
                <div class="subscription-health__copy">
                  <strong>
                    {row.name} · {row.connection.label}
                  </strong>
                  <p>{row.issue.message}</p>
                </div>
                <div class="subscription-health__actions">
                  <button
                    type="button"
                    class="btn btn--outline btn--sm"
                    aria-label={`Check ${row.connection.label} again`}
                    disabled={isConnectionTestRunning(row.connection.id)}
                    onClick={() => void runConnectionTest(row.connection.id)}
                  >
                    {isConnectionTestRunning(row.connection.id) ? 'Checking…' : 'Check again'}
                  </button>
                  <button
                    type="button"
                    class="btn btn--outline btn--sm"
                    aria-label={`Sign in again for ${row.connection.label}`}
                    disabled={!props.canManage}
                    onClick={() => props.onManage(row.provider, row.result, row.connection.label)}
                  >
                    Sign in again
                  </button>
                </div>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  );
};

export default SubscriptionHealthBanner;
