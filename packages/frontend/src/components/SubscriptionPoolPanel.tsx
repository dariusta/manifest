import { createResource, createSignal, For, Show, type Component } from 'solid-js';
import { providerIcon } from './ProviderIcon.jsx';
import { toast } from '../services/toast-store.js';
import {
  createSubscriptionPool,
  deleteSubscriptionPool,
  listSubscriptionPools,
  updateSubscriptionPool,
  type SubscriptionPool,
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

interface Draft {
  provider: string;
  name: string;
  mode: SubscriptionPoolMode;
  members: string[];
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

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

const SubscriptionPoolPanel: Component<Props> = (props) => {
  const groups = () => poolGroups(props.connections);
  const [pools, { refetch }] = createResource(
    () => (groups().length > 0 ? 'pools' : false),
    // A failed read must not throw into the route's Suspense: with no error
    // boundary that aborts the navigation and the sidebar click does nothing.
    async () => {
      try {
        return { pools: (await listSubscriptionPools()).pools, failed: false };
      } catch {
        return { pools: [] as SubscriptionPool[], failed: true };
      }
    },
  );
  const [draft, setDraft] = createSignal<Draft | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [drag, setDrag] = createSignal<{ poolId: string; index: number } | null>(null);
  const [dropSlot, setDropSlot] = createSignal<number | null>(null);
  const [confirmDelete, setConfirmDelete] = createSignal<string | null>(null);

  const nameFor = (provider: string) => props.names[provider] ?? provider;
  const poolsFor = (provider: string) =>
    (pools()?.pools ?? []).filter((pool) => pool.provider === provider.toLowerCase());
  const modeDetail = (mode: SubscriptionPoolMode) =>
    SUBSCRIPTION_POOL_MODES.find((option) => option.mode === mode)!.detail;

  const run = async (key: string, action: () => Promise<unknown>, failure: string) => {
    setBusy(key);
    try {
      await action();
      await refetch();
      props.onChanged();
      return true;
    } catch (error) {
      toast.error(errorText(error, failure));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const update = (
    pool: SubscriptionPool,
    input: Partial<Pick<SubscriptionPool, 'name' | 'mode' | 'members'>>,
  ) => run(pool.id, () => updateSubscriptionPool(pool.id, input), 'Could not update the pool');

  const startDraft = (provider: string, connections: PoolConnection[]) => {
    setDraft({
      provider,
      name: poolsFor(provider).length === 0 ? 'Main' : '',
      mode: 'failover',
      members: connections.map((connection) => connection.label),
    });
  };

  const toggleDraftMember = (label: string) => {
    const current = draft();
    if (!current) return;
    const members = current.members.includes(label)
      ? current.members.filter((member) => member !== label)
      : [...current.members, label];
    setDraft({ ...current, members });
  };

  const saveDraft = async () => {
    const current = draft();
    if (!current) return;
    const created = await run(
      'new',
      () =>
        createSubscriptionPool({
          provider: current.provider,
          name: current.name.trim(),
          mode: current.mode,
          members: current.members,
        }),
      'Could not create the pool',
    );
    if (created) {
      setDraft(null);
      toast.success(`Pool "${current.name.trim()}" created`);
    }
  };

  const removePool = async (pool: SubscriptionPool) => {
    if (confirmDelete() !== pool.id) {
      setConfirmDelete(pool.id);
      return;
    }
    setConfirmDelete(null);
    await run(pool.id, () => deleteSubscriptionPool(pool.id), 'Could not delete the pool');
  };

  const reorder = (pool: SubscriptionPool, from: number, slot: number | null) => {
    if (slot === null || busy()) return;
    const next = reorderAtSlot(pool.members, from, slot);
    if (next) void update(pool, { members: next });
  };

  const slotFromEvent = (event: DragEvent, from: number) => {
    const list = event.currentTarget as HTMLElement;
    const cards = [...list.querySelectorAll<HTMLElement>('.fallback-list__card')];
    return dropSlotFor(
      event.clientY,
      from,
      cards.map((card, i) => {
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
            Pools could not be loaded. Reload to try again.
          </p>
        </Show>
        <For each={groups()}>
          {(group) => {
            const connected = () => new Set(group.connections.map((c) => c.label.toLowerCase()));
            return (
              <section class="routing-card" style="margin-bottom: 16px;">
                <div class="routing-card__header">
                  <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
                    <span class="fallback-list__icon" title={nameFor(group.provider)}>
                      {providerIcon(group.provider, 16)}
                    </span>
                    <span class="routing-card__tier">{nameFor(group.provider)}</span>
                  </div>
                  <button
                    type="button"
                    class="btn btn--outline btn--sm"
                    disabled={draft()?.provider === group.provider}
                    onClick={() => startDraft(group.provider, group.connections)}
                  >
                    New pool
                  </button>
                </div>

                <Show when={draft()?.provider === group.provider ? draft() : null}>
                  {(current) => (
                    <div
                      class="routing-card"
                      style="margin-bottom: 12px;"
                      aria-label={`New ${nameFor(group.provider)} pool`}
                    >
                      <label class="routing-card__desc" style="display: block;">
                        Name
                        <input
                          class="input"
                          style="display: block; width: 100%; margin-top: 4px;"
                          maxLength={80}
                          value={current().name}
                          placeholder="For example: team"
                          onInput={(event) =>
                            setDraft({ ...current(), name: event.currentTarget.value })
                          }
                        />
                      </label>
                      <div role="group" aria-label="New pool mode" style="margin: 8px 0;">
                        <For each={SUBSCRIPTION_POOL_MODES}>
                          {(option) => (
                            <button
                              type="button"
                              class="btn btn--sm"
                              classList={{
                                'btn--primary': current().mode === option.mode,
                                'btn--outline': current().mode !== option.mode,
                              }}
                              style="margin-right: 6px;"
                              aria-pressed={current().mode === option.mode}
                              onClick={() => setDraft({ ...current(), mode: option.mode })}
                            >
                              {option.label}
                            </button>
                          )}
                        </For>
                      </div>
                      <p class="routing-card__desc">{modeDetail(current().mode)}</p>
                      <fieldset style="border: none; padding: 0; margin: 0 0 8px;">
                        <legend class="routing-card__desc">
                          Accounts, tried in the order ticked
                        </legend>
                        <For each={group.connections}>
                          {(connection) => (
                            <label style="display: block;">
                              <input
                                type="checkbox"
                                checked={current().members.includes(connection.label)}
                                onChange={() => toggleDraftMember(connection.label)}
                              />{' '}
                              {connection.label}
                            </label>
                          )}
                        </For>
                      </fieldset>
                      <button
                        type="button"
                        class="btn btn--primary btn--sm"
                        disabled={
                          !!busy() || current().name.trim() === '' || current().members.length === 0
                        }
                        onClick={() => void saveDraft()}
                      >
                        Create pool
                      </button>
                      <button
                        type="button"
                        class="btn btn--outline btn--sm"
                        style="margin-left: 6px;"
                        onClick={() => setDraft(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </Show>

                <Show
                  when={poolsFor(group.provider).length > 0}
                  fallback={
                    <Show when={draft()?.provider !== group.provider}>
                      <p class="routing-card__desc">
                        No pools yet. Create one to group these accounts as one backup chain.
                      </p>
                    </Show>
                  }
                >
                  <For each={poolsFor(group.provider)}>
                    {(pool) => {
                      const available = () =>
                        group.connections.filter(
                          (connection) =>
                            !pool.members.some(
                              (member) => member.toLowerCase() === connection.label.toLowerCase(),
                            ),
                        );
                      const draggingHere = () => drag()?.poolId === pool.id;
                      return (
                        <div
                          class="routing-card"
                          style="margin-bottom: 12px;"
                          aria-label={`${pool.name} pool`}
                        >
                          <div class="routing-card__header">
                            <input
                              class="input"
                              aria-label={`Rename ${pool.name}`}
                              maxLength={80}
                              value={pool.name}
                              disabled={busy() === pool.id}
                              onChange={(event) => {
                                const name = event.currentTarget.value.trim();
                                if (name && name !== pool.name) void update(pool, { name });
                                else event.currentTarget.value = pool.name;
                              }}
                            />
                            <div role="group" aria-label={`${pool.name} mode`}>
                              <For each={SUBSCRIPTION_POOL_MODES}>
                                {(option) => (
                                  <button
                                    type="button"
                                    class="btn btn--sm"
                                    classList={{
                                      'btn--primary': pool.mode === option.mode,
                                      'btn--outline': pool.mode !== option.mode,
                                    }}
                                    style="margin-left: 6px;"
                                    aria-pressed={pool.mode === option.mode}
                                    disabled={busy() === pool.id}
                                    onClick={() =>
                                      pool.mode !== option.mode &&
                                      void update(pool, { mode: option.mode })
                                    }
                                  >
                                    {option.label}
                                  </button>
                                )}
                              </For>
                              <button
                                type="button"
                                class="btn btn--outline btn--sm"
                                style="margin-left: 6px;"
                                disabled={busy() === pool.id}
                                onClick={() => void removePool(pool)}
                              >
                                {confirmDelete() === pool.id ? 'Confirm delete' : 'Delete'}
                              </button>
                            </div>
                          </div>
                          <p class="routing-card__desc">
                            {modeDetail(pool.mode)} Drag to reorder. A failure tries at most the
                            next 16.
                          </p>
                          <div
                            class="fallback-list"
                            onDragOver={(event) => {
                              const current = drag();
                              if (!current || current.poolId !== pool.id || busy()) return;
                              event.preventDefault();
                              setDropSlot(slotFromEvent(event, current.index));
                            }}
                            onDrop={(event) => {
                              event.preventDefault();
                              const current = drag();
                              const slot =
                                dropSlot() ??
                                (current?.poolId === pool.id
                                  ? slotFromEvent(event, current.index)
                                  : null);
                              setDrag(null);
                              setDropSlot(null);
                              if (current?.poolId === pool.id) reorder(pool, current.index, slot);
                            }}
                            onDragEnd={() => {
                              setDrag(null);
                              setDropSlot(null);
                            }}
                          >
                            <div class="fallback-list__items">
                              <For each={pool.members}>
                                {(label, index) => (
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
                                        'fallback-list__card--swapping': busy() === pool.id,
                                        'fallback-list__card--skipped': !connected().has(
                                          label.toLowerCase(),
                                        ),
                                      }}
                                      draggable={!busy()}
                                      on:dragstart={(event) => {
                                        setDrag({ poolId: pool.id, index: index() });
                                        event.dataTransfer?.setData('text/plain', label);
                                      }}
                                    >
                                      <Grip />
                                      <span class="fallback-list__rank">{index() + 1}</span>
                                      <span class="fallback-list__model">{label}</span>
                                      <span class="routing-card__sub">
                                        {!connected().has(label.toLowerCase())
                                          ? 'Disconnected'
                                          : index() === 0
                                            ? 'Primary'
                                            : 'Backup'}
                                      </span>
                                      <Show when={index() > 0}>
                                        <button
                                          type="button"
                                          class="fallback-list__remove"
                                          aria-label={`Move ${label} earlier in ${pool.name}`}
                                          disabled={!!busy()}
                                          onClick={() => reorder(pool, index(), index() - 1)}
                                        >
                                          Up
                                        </button>
                                      </Show>
                                      <Show when={pool.members.length > 1}>
                                        <button
                                          type="button"
                                          class="fallback-list__remove"
                                          aria-label={`Remove ${label} from ${pool.name}`}
                                          disabled={!!busy()}
                                          onClick={() =>
                                            void update(pool, {
                                              members: pool.members.filter((m) => m !== label),
                                            })
                                          }
                                        >
                                          ×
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
                                    draggingHere() && dropSlot() === pool.members.length,
                                }}
                              />
                            </div>
                          </div>
                          <Show when={available().length > 0}>
                            <select
                              class="input"
                              aria-label={`Add an account to ${pool.name}`}
                              disabled={busy() === pool.id}
                              value=""
                              onChange={(event) => {
                                const label = event.currentTarget.value;
                                event.currentTarget.value = '';
                                if (label) void update(pool, { members: [...pool.members, label] });
                              }}
                            >
                              <option value="">Add an account…</option>
                              <For each={available()}>
                                {(connection) => (
                                  <option value={connection.label}>{connection.label}</option>
                                )}
                              </For>
                            </select>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </Show>
              </section>
            );
          }}
        </For>
      </div>
    </Show>
  );
};

export default SubscriptionPoolPanel;
