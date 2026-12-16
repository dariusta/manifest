import {
  createMemo,
  createResource,
  createSignal,
  For,
  onCleanup,
  onMount,
  Show,
  type Component,
} from 'solid-js';
import {
  getAvailableModels,
  getEnabledProviders,
  getProviders,
  overrideTier,
  setFallbacks,
  overrideSpecificity,
  setSpecificityFallbacks,
  overrideHeaderTier,
  setHeaderTierFallbacks,
  type AuthType,
  type ConnectionUsage,
  type ModelRoute,
} from '../../services/api.js';
import { resolveProviderId } from '../../services/routing-utils.js';

export interface BlockedConnection {
  provider: string;
  authType?: AuthType;
  label?: string;
}

interface Props {
  connection: BlockedConnection;
  usages: ConnectionUsage[];
  loading: boolean;
  error: string | null;
  deleting: boolean;
  onClose: () => void;
  onSwapped: () => void | Promise<void>;
  onRetryLoad?: () => void;
  onRetryDelete: () => void;
}

const surfaceLabel = { tier: 'Routing tier', specificity: 'Task-specific', header: 'Custom rule' };
const primaryWriters = {
  tier: overrideTier,
  specificity: overrideSpecificity,
  header: overrideHeaderTier,
};
const fallbackWriters = {
  tier: setFallbacks,
  specificity: setSpecificityFallbacks,
  header: setHeaderTierFallbacks,
};
const providerId = (name: string) => resolveProviderId(name) ?? name.toLowerCase();
const describe = (route: ModelRoute) =>
  `${route.model} · ${route.provider} (${route.keyLabel ?? route.authType})`;

async function getReplacements(agent: string, target: BlockedConnection): Promise<ModelRoute[]> {
  const [models, providers, { enabled }] = await Promise.all([
    getAvailableModels(agent),
    getProviders(agent),
    getEnabledProviders(agent),
  ]);
  const connections = providers.filter((item) => item.is_active && enabled.includes(item.id));
  return models.flatMap((model) =>
    connections.flatMap((item) => {
      if (
        providerId(model.provider) !== providerId(item.provider) ||
        model.auth_type !== item.auth_type
      )
        return [];
      if (
        providerId(item.provider) === providerId(target.provider) &&
        (!target.authType || item.auth_type === target.authType) &&
        (!target.label || item.label.toLowerCase() === target.label.toLowerCase())
      )
        return [];
      return [
        {
          model: model.model_name,
          provider: item.provider,
          authType: item.auth_type,
          keyLabel: item.label,
        },
      ];
    }),
  );
}

async function swapSlot(usage: ConnectionUsage, next: ModelRoute) {
  const { agentName, slotId, surface, position } = usage;
  if (position === 'primary') {
    await primaryWriters[surface](
      agentName,
      slotId,
      next.model,
      next.provider,
      next.authType,
      next.keyLabel ?? undefined,
    );
    return;
  }
  const index = Number(position.slice('fallback '.length)) - 1;
  if (!usage.fallbackRoutes[index])
    throw new Error('This fallback changed. Refresh and try again.');
  const routes = usage.fallbackRoutes.map((route, i) => (i === index ? next : route));
  await fallbackWriters[surface](
    agentName,
    slotId,
    routes.map((route) => route.model),
    routes,
  );
}

const UsageRow: Component<{
  usage: ConnectionUsage;
  options: ModelRoute[];
  busy: boolean;
  onSwap: (usage: ConnectionUsage, route: ModelRoute) => void;
}> = (props) => {
  const [selected, setSelected] = createSignal('');
  const name = () =>
    `${surfaceLabel[props.usage.surface]}: ${props.usage.name} · ${props.usage.position}`;
  const primary = () => props.usage.primaryRoute ?? props.usage.overrideRoute;
  return (
    <section style="border: 1px solid hsl(var(--border)); border-radius: 8px; padding: 12px;">
      <strong>{name()}</strong>
      <p>Assigned model: {props.usage.model}</p>
      <div>Primary: {primary() ? describe(primary()!) : 'Not set'}</div>
      <For each={props.usage.fallbackRoutes}>
        {(route, index) => (
          <div>
            Fallback {index() + 1}: {describe(route)}
          </div>
        )}
      </For>
      <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px;">
        <select
          class="provider-detail__input"
          style="min-width: 0; flex: 1;"
          aria-label={`Replacement for ${props.usage.displayName ?? props.usage.agentName} ${name()}`}
          disabled={props.busy || !props.options.length}
          value={selected()}
          onChange={(event) => setSelected(event.currentTarget.value)}
        >
          <option value="">
            {props.options.length
              ? 'Choose another connection and model'
              : 'No alternative connection models available'}
          </option>
          <For each={props.options}>
            {(route, index) => <option value={String(index())}>{describe(route)}</option>}
          </For>
        </select>
        <button
          type="button"
          class="btn btn--outline btn--sm"
          disabled={props.busy || selected() === ''}
          onClick={() => {
            const route = props.options[Number(selected())];
            if (route) props.onSwap(props.usage, route);
          }}
        >
          Swap
        </button>
      </div>
    </section>
  );
};

const HarnessUsages: Component<{
  agent: string;
  usages: ConnectionUsage[];
  connection: BlockedConnection;
  busy: boolean;
  onSwap: (usage: ConnectionUsage, route: ModelRoute) => void;
}> = (props) => {
  const [options, { refetch }] = createResource(
    () => props.agent,
    (agent) => getReplacements(agent, props.connection),
  );
  return (
    <section style="display: grid; gap: 8px; margin-bottom: 16px;">
      <strong>{props.usages[0]?.displayName ?? props.agent}</strong>
      <Show when={options.loading}>
        <p role="status">Loading replacement models…</p>
      </Show>
      <Show when={options.error}>
        <p role="alert">
          Couldn't load replacement models.{' '}
          <button type="button" onClick={() => void refetch()}>
            Retry
          </button>
        </p>
      </Show>
      <For each={props.usages}>
        {(usage) => (
          <UsageRow
            usage={usage}
            options={options.error ? [] : (options() ?? [])}
            busy={props.busy || options.loading}
            onSwap={props.onSwap}
          />
        )}
      </For>
    </section>
  );
};

const DisconnectBlockedModal: Component<Props> = (props) => {
  const [swapping, setSwapping] = createSignal(false);
  const [swapError, setSwapError] = createSignal('');
  const busy = () => props.loading || props.deleting || swapping();
  const close = () => {
    if (!swapping() && !props.deleting) props.onClose();
  };
  const groups = createMemo(() => {
    const result = new Map<string, ConnectionUsage[]>();
    for (const usage of props.usages) {
      const group = result.get(usage.agentName);
      if (group) group.push(usage);
      else result.set(usage.agentName, [usage]);
    }
    return result;
  });
  let dialog!: HTMLDialogElement;
  onMount(() => {
    const trigger = document.activeElement;
    dialog.showModal();
    onCleanup(() => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    });
  });

  async function swap(usage: ConnectionUsage, route: ModelRoute) {
    if (busy()) return;
    setSwapping(true);
    setSwapError('');
    try {
      await swapSlot(usage, route);
      await props.onSwapped();
    } catch (error) {
      setSwapError(error instanceof Error ? error.message : 'Could not update routing.');
    } finally {
      setSwapping(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      class="modal-card"
      aria-label="Connection still in use"
      style="width: min(640px, calc(100% - 32px)); max-height: 85vh; overflow: auto; margin: auto; padding: 24px;"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2>Connection still in use</h2>
      <p>
        Move the routing slots using {props.connection.label ?? props.connection.provider} to
        another connection before deleting it.
      </p>
      <Show when={props.loading}>
        <p role="status">Checking routing…</p>
      </Show>
      <Show when={props.error}>
        <p role="alert">{props.error}</p>
        <Show when={props.onRetryLoad}>
          <button type="button" onClick={() => props.onRetryLoad?.()}>
            Retry
          </button>
        </Show>
      </Show>
      <Show when={swapError()}>
        <p role="alert">{swapError()}</p>
      </Show>
      <Show when={!props.loading && !props.error && !props.usages.length}>
        <p role="status">No routing slots still use this connection.</p>
      </Show>
      <For each={[...groups().keys()]}>
        {(agent) => (
          <HarnessUsages
            agent={agent}
            usages={groups().get(agent) ?? []}
            connection={props.connection}
            busy={busy() || !!props.error}
            onSwap={swap}
          />
        )}
      </For>
      <div style="display: flex; justify-content: flex-end; gap: 8px;">
        <button
          type="button"
          class="btn btn--outline btn--sm"
          onClick={close}
          disabled={swapping() || props.deleting}
        >
          Cancel
        </button>
        <button
          type="button"
          class="btn btn--danger btn--sm"
          disabled={busy() || !!props.error || props.usages.length > 0}
          onClick={props.onRetryDelete}
        >
          {props.deleting ? 'Deleting…' : 'Delete connection'}
        </button>
      </div>
    </dialog>
  );
};

export default DisconnectBlockedModal;
