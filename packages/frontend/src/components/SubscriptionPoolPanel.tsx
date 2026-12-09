import { createResource, createSignal, For, Show, type Component } from 'solid-js';
import { providerIcon } from './ProviderIcon.jsx';
import { toast } from '../services/toast-store.js';
import {
  listSubscriptionPools,
  reorderSubscriptionConnections,
  setSubscriptionPool,
} from '../services/api/subscription-pools.js';
import {
  dropSlotFor,
  poolGroups,
  reorderAtSlot,
  SUBSCRIPTION_POOL_MODES,
  type PoolConnection,
  type SubscriptionPoolMode,
} from '../services/subscription-pool.js';
import '../styles/routing.css';

interface Props {
  connections: PoolConnection[];
  names: Record<string, string>;
  onChanged: () => void;
}

const Grip: Component = () => (
  <svg
    class="fallback-list__drag-handle"
    width="10"
    height="14"
    viewBox="0 0 10 14"
    aria-hidden="true"
  >
    <circle cx="2" cy="2" r="1" fill="currentColor" />
    <circle cx="8" cy="2" r="1" fill="currentColor" />
    <circle cx="2" cy="7" r="1" fill="currentColor" />
    <circle cx="8" cy="7" r="1" fill="currentColor" />
    <circle cx="2" cy="12" r="1" fill="currentColor" />
    <circle cx="8" cy="12" r="1" fill="currentColor" />
  </svg>
);

const SubscriptionPoolPanel: Component<Props> = (props) => {
  const groups = () => poolGroups(props.connections);
  const [pools, { refetch }] = createResource(
    () =>
      groups().length > 0
        ? groups()
            .map((group) => group.provider)
            .join('\0')
        : false,
    // A failed read must not throw into the route's Suspense: with no error
    // boundary that aborts the navigation and the sidebar click does nothing.
    async () => {
      try {
        return { ...(await listSubscriptionPools()), failed: false };
      } catch {
        return { pools: [], failed: true };
      }
    },
  );
  const [drag, setDrag] = createSignal<{ provider: string; index: number } | null>(null);
  const [dropSlot, setDropSlot] = createSignal<number | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  let listRef: HTMLDivElement | undefined;

  const modeFor = (provider: string): SubscriptionPoolMode =>
    pools()?.pools.find((pool) => pool.provider.toLowerCase() === provider.toLowerCase())?.mode ??
    'off';
  const nameFor = (provider: string) => props.names[provider] ?? provider;

  const saveMode = async (provider: string, mode: SubscriptionPoolMode) => {
    try {
      await setSubscriptionPool(provider, mode);
      await refetch();
      props.onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the subscription pool');
    }
  };

  const persistOrder = async (provider: string, labels: string[]) => {
    setBusy(provider);
    try {
      await reorderSubscriptionConnections(provider, labels);
      toast.success('Pool order updated');
      props.onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not reorder connections');
    } finally {
      setBusy(null);
    }
  };

  const slotFor = (clientY: number, from: number): number | null => {
    const cards = listRef?.querySelectorAll<HTMLElement>('.fallback-list__card');
    if (!cards || cards.length === 0) return null;
    return dropSlotFor(
      clientY,
      from,
      [...cards].map((card, i) => {
        const rect = card.getBoundingClientRect();
        return rect.height === 0 ? i * 20 + 10 : rect.top + rect.height / 2;
      }),
    );
  };

  return (
    <Show when={groups().length > 0}>
      <div class="pool-page__groups">
        <Show when={pools()?.failed}>
          <p class="routing-card__desc" role="status">
            Pool settings could not be loaded, so every pool shows as Off. Reload to try again.
          </p>
        </Show>
        <For each={groups()}>
          {(group) => {
            const labels = () => group.connections.map((connection) => connection.label);
            const draggingHere = () => drag()?.provider === group.provider;
            return (
              <section class="routing-card" style="margin-bottom: 16px;">
                <div class="routing-card__header">
                  <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
                    <span class="fallback-list__icon" title={nameFor(group.provider)}>
                      {providerIcon(group.provider, 16)}
                    </span>
                    <span class="routing-card__tier">{nameFor(group.provider)}</span>
                  </div>
                  <div role="group" aria-label={`${nameFor(group.provider)} pool mode`}>
                    <For each={SUBSCRIPTION_POOL_MODES}>
                      {(option) => (
                        <button
                          type="button"
                          class="btn btn--sm"
                          classList={{
                            'btn--primary': modeFor(group.provider) === option.mode,
                            'btn--outline': modeFor(group.provider) !== option.mode,
                          }}
                          style="margin-left: 6px;"
                          aria-pressed={modeFor(group.provider) === option.mode}
                          title={option.detail}
                          onClick={() => void saveMode(group.provider, option.mode)}
                        >
                          {option.label}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
                <p class="routing-card__desc">
                  {
                    SUBSCRIPTION_POOL_MODES.find(
                      (option) => option.mode === modeFor(group.provider),
                    )?.detail
                  }{' '}
                  Drag to reorder. A failure tries the next 16.
                </p>
                <div
                  class="fallback-list"
                  onDragOver={(event) => {
                    if (!draggingHere() || busy()) return;
                    event.preventDefault();
                    const from = drag()?.index;
                    if (from === undefined) return;
                    listRef = event.currentTarget as HTMLDivElement;
                    setDropSlot(slotFor(event.clientY, from));
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    const from = drag()?.index;
                    listRef = event.currentTarget as HTMLDivElement;
                    let slot =
                      dropSlot() ?? (from === undefined ? null : slotFor(event.clientY, from));
                    if (slot === null && from !== undefined && from > 0) slot = from - 1;
                    setDrag(null);
                    setDropSlot(null);
                    if (from === undefined || slot === null || busy()) return;
                    const next = reorderAtSlot(labels(), from, slot);
                    if (!next) return;
                    void persistOrder(group.provider, next);
                  }}
                  onDragEnd={() => {
                    setDrag(null);
                    setDropSlot(null);
                  }}
                >
                  <div class="fallback-list__items">
                    <For each={group.connections}>
                      {(connection, index) => (
                        <>
                          <div
                            class="fallback-list__drop-indicator"
                            classList={{
                              'fallback-list__drop-indicator--active':
                                draggingHere() && dropSlot() === index(),
                            }}
                          />
                          <div
                            class="fallback-list__card"
                            classList={{
                              'fallback-list__card--dragging':
                                draggingHere() && drag()?.index === index(),
                              'fallback-list__card--swapping': busy() === group.provider,
                              'fallback-list__card--skipped': modeFor(group.provider) === 'off',
                            }}
                            draggable={!busy()}
                            on:dragstart={(event) => {
                              setDrag({ provider: group.provider, index: index() });
                              event.dataTransfer?.setData('text/plain', String(index()));
                            }}
                          >
                            <Grip />
                            <span class="fallback-list__rank">{index() + 1}</span>
                            <span class="fallback-list__model">{connection.label}</span>
                            <span class="routing-card__sub">
                              {index() === 0 ? 'Primary' : 'Backup'}
                            </span>
                            <Show when={index() > 0}>
                              <button
                                type="button"
                                class="fallback-list__remove"
                                aria-label={`Move ${connection.label} earlier`}
                                disabled={!!busy()}
                                onClick={() => {
                                  const current = labels();
                                  const from = current.findIndex(
                                    (label) =>
                                      label.toLowerCase() === connection.label.toLowerCase(),
                                  );
                                  const next = reorderAtSlot(current, from, Math.max(0, from - 1));
                                  if (!next) return;
                                  void persistOrder(group.provider, next);
                                }}
                              >
                                Up
                              </button>
                            </Show>
                          </div>
                        </>
                      )}
                    </For>
                    <div
                      class="fallback-list__drop-indicator"
                      classList={{
                        'fallback-list__drop-indicator--active':
                          draggingHere() && dropSlot() === group.connections.length,
                      }}
                    />
                  </div>
                </div>
              </section>
            );
          }}
        </For>
      </div>
    </Show>
  );
};

export default SubscriptionPoolPanel;
