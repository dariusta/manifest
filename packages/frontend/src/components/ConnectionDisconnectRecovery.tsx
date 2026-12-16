import { createResource, createSignal, lazy, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import type { BlockedConnection } from '../pages/providers/DisconnectBlockedModal.js';
import { ApiMutationError } from '../services/api/core.js';
import { getConnectionUsages } from '../services/api/routing.js';
import { toast } from '../services/toast-store.js';

const DisconnectBlockedModal = lazy(() => import('../pages/providers/DisconnectBlockedModal.js'));

type Disconnect = () => Promise<void>;

export function createDisconnectRecovery() {
  const [blocked, setBlocked] = createSignal<{
    connection: BlockedConnection;
    disconnect: Disconnect;
  }>();
  const [deleting, setDeleting] = createSignal(false);
  const [usages, { refetch }] = createResource(blocked, async ({ connection }) => {
    try {
      const result = await getConnectionUsages(
        connection.provider,
        connection.authType,
        connection.label,
      );
      return { usages: result.usages, error: null };
    } catch {
      return { usages: [], error: "Couldn't load routing for this connection." };
    }
  });

  const run = async (
    connection: BlockedConnection,
    disconnect: Disconnect,
    onBlocked?: () => void,
  ) => {
    if (deleting()) return;
    setDeleting(true);
    try {
      await disconnect();
      setBlocked(undefined);
    } catch (error) {
      if (
        error instanceof ApiMutationError &&
        error.status === 409 &&
        /assigned to routing/.test(error.message)
      ) {
        onBlocked?.();
        setBlocked({ connection, disconnect });
      } else if (!(error instanceof ApiMutationError)) {
        toast.error(error instanceof Error ? error.message : 'Failed to disconnect');
      }
    } finally {
      setDeleting(false);
    }
  };

  const Dialog = () => (
    <Show when={blocked()}>
      {(target) => (
        <Portal>
          <DisconnectBlockedModal
            connection={target().connection}
            usages={usages()?.usages ?? []}
            loading={usages.loading}
            error={usages()?.error ?? null}
            deleting={deleting()}
            onClose={() => {
              if (!deleting()) setBlocked(undefined);
            }}
            onSwapped={async () => {
              await refetch();
            }}
            onRetryLoad={() => {
              void refetch();
            }}
            onRetryDelete={() => {
              if (usages.loading || usages()?.error !== null || usages()?.usages.length !== 0)
                return;
              const { connection, disconnect } = target();
              void run(connection, disconnect);
            }}
          />
        </Portal>
      )}
    </Show>
  );
  return { run, Dialog, deleting };
}
