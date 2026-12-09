import { createResource, createSignal, Show, type Component } from 'solid-js';
import { A } from '@solidjs/router';
import { Title } from '@solidjs/meta';
import ErrorState from '../../components/ErrorState.jsx';
import SubscriptionPoolPanel from '../../components/SubscriptionPoolPanel.jsx';
import { getProviders } from '../../services/api/providers.js';
import { PROVIDERS } from '../../services/providers.js';
import type { PoolConnection } from '../../services/subscription-pool.js';

function providerName(id: string, displayName: string | null | undefined): string {
  return displayName ?? PROVIDERS.find((provider) => provider.id === id)?.name ?? id;
}

const Pool: Component = () => {
  const [loadError, setLoadError] = createSignal<unknown>(null);
  const [providers, { refetch }] = createResource(async () => {
    try {
      const result = await getProviders();
      setLoadError(null);
      return result;
    } catch (error) {
      setLoadError(error);
      return { providers: [] };
    }
  });

  const connections = (): PoolConnection[] =>
    (providers()?.providers ?? [])
      .filter((group) => group.auth_type === 'subscription')
      .flatMap((group) =>
        group.connections.map((connection) => ({
          provider: group.provider,
          label: connection.label,
          priority: connection.priority,
          is_active: connection.is_active,
          auth_type: group.auth_type,
        })),
      );
  const names = (): Record<string, string> =>
    Object.fromEntries(
      (providers()?.providers ?? [])
        .filter((group) => group.auth_type === 'subscription')
        .map((group) => [group.provider, providerName(group.provider, group.display_name)]),
    );

  return (
    <div class="container--lg">
      <Title>Pool | Manifest</Title>
      <div class="page-header" style="border-bottom: none; padding-bottom: 0;">
        <div>
          <h1 class="page-header__title">Pool</h1>
          <p class="page-header__subtitle">
            Group a provider's subscription accounts into named pools. A provider can have as many
            pools as you like, and an account can be in more than one. Pick a pool as a fallback in
            Routing, and its accounts are tried in order.
          </p>
        </div>
      </div>

      <Show when={providers.loading && !providers()}>
        <div class="routing-card" role="status">
          Loading pools…
        </div>
      </Show>
      <Show when={loadError()}>
        <ErrorState error={loadError()} onRetry={() => void refetch()} />
      </Show>
      <Show when={!providers.loading && !loadError()}>
        <SubscriptionPoolPanel
          connections={connections()}
          names={names()}
          onChanged={() => void refetch()}
        />
        <Show when={connections().filter((connection) => connection.is_active).length === 0}>
          <div class="routing-card">
            <h2 class="routing-card__tier">No subscriptions yet</h2>
            <p class="routing-card__desc">
              Connect a subscription, name each account, then group them into pools here.
            </p>
            <A class="btn btn--primary btn--sm" href="/providers/subscriptions">
              Connect a subscription
            </A>
          </div>
        </Show>
      </Show>
    </div>
  );
};

export default Pool;
