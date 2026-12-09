import { createResource, For, Show, type Component } from 'solid-js';
import { toast } from '../services/toast-store.js';
import {
  listSubscriptionPools,
  reorderSubscriptionConnections,
  setSubscriptionPool,
} from '../services/api/subscription-pools.js';
import {
  moveLabel,
  poolGroups,
  SUBSCRIPTION_POOL_MODES,
  type PoolConnection,
  type SubscriptionPoolMode,
} from '../services/subscription-pool.js';

interface Props {
  connections: PoolConnection[];
  names: Record<string, string>;
  onChanged: () => void;
}

const SubscriptionPoolPanel: Component<Props> = (props) => {
  const groups = () => poolGroups(props.connections);
  const [pools, { refetch }] = createResource(
    () =>
      groups().length > 0
        ? groups()
            .map((group) => group.provider)
            .join('\0')
        : false,
    () => listSubscriptionPools(),
  );
  const modeFor = (provider: string): SubscriptionPoolMode =>
    pools()?.pools.find((pool) => pool.provider.toLowerCase() === provider.toLowerCase())?.mode ??
    'off';

  const saveMode = async (provider: string, mode: SubscriptionPoolMode) => {
    try {
      await setSubscriptionPool(provider, mode);
      await refetch();
      props.onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the subscription pool');
    }
  };

  const move = async (provider: string, labels: string[], label: string, direction: -1 | 1) => {
    const next = moveLabel(labels, label, direction);
    if (!next) return;
    try {
      await reorderSubscriptionConnections(provider, next);
      props.onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not reorder connections');
    }
  };

  return (
    <Show when={groups().length > 0}>
      <section
        class="panel"
        style="padding: 16px; margin-bottom: 16px;"
        aria-label="Subscription pools"
      >
        <h3 style="margin: 0 0 4px; font-size: var(--font-size-base);">Backup subscriptions</h3>
        <p style="margin: 0 0 12px; color: hsl(var(--muted-foreground)); font-size: var(--font-size-sm);">
          Name a connection, for example victor, then pin that name when you pick the model in
          Routing. Turn on backups or cycle so the others cover it. A failure tries the next 16 in
          this order.
        </p>
        <For each={groups()}>
          {(group) => (
            <div style="margin-top: 12px;">
              <div style="font-weight: 600; margin-bottom: 8px;">
                {props.names[group.provider] ?? group.provider}
              </div>
              <div
                role="group"
                aria-label={`${props.names[group.provider] ?? group.provider} pool mode`}
              >
                <For each={SUBSCRIPTION_POOL_MODES}>
                  {(option) => (
                    <button
                      type="button"
                      class="btn btn--sm"
                      classList={{
                        'btn--primary': modeFor(group.provider) === option.mode,
                        'btn--outline': modeFor(group.provider) !== option.mode,
                      }}
                      style="margin-right: 8px;"
                      aria-pressed={modeFor(group.provider) === option.mode}
                      title={option.detail}
                      onClick={() => void saveMode(group.provider, option.mode)}
                    >
                      {option.label}
                    </button>
                  )}
                </For>
              </div>
              <p style="margin: 8px 0; color: hsl(var(--muted-foreground)); font-size: var(--font-size-sm);">
                {
                  SUBSCRIPTION_POOL_MODES.find((option) => option.mode === modeFor(group.provider))
                    ?.detail
                }
              </p>
              <ol style="margin: 0; padding-left: 20px;">
                <For each={group.connections}>
                  {(connection, index) => (
                    <li style="margin-bottom: 6px;">
                      <span>{connection.label}</span>
                      <button
                        type="button"
                        class="btn btn--outline btn--sm"
                        style="margin-left: 8px;"
                        aria-label={`Move ${connection.label} up`}
                        disabled={index() === 0}
                        onClick={() =>
                          void move(
                            group.provider,
                            group.connections.map((item) => item.label),
                            connection.label,
                            -1,
                          )
                        }
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        class="btn btn--outline btn--sm"
                        style="margin-left: 4px;"
                        aria-label={`Move ${connection.label} down`}
                        disabled={index() === group.connections.length - 1}
                        onClick={() =>
                          void move(
                            group.provider,
                            group.connections.map((item) => item.label),
                            connection.label,
                            1,
                          )
                        }
                      >
                        Down
                      </button>
                    </li>
                  )}
                </For>
              </ol>
            </div>
          )}
        </For>
      </section>
    </Show>
  );
};

export default SubscriptionPoolPanel;
