// The store core's side of a tab's sync-state read (`StoreHandle.subscribeSyncState` and
// `syncState`): it answers each `subscribeSyncState` with the coordinator's current `syncState` at
// once and again after each change, as `syncState` events naming the request's subscription id,
// until `unsubscribeSyncState` names it or the core closes the feed. The id is opaque here: the
// multi-tab leader has already namespaced it per tab, and routes the events back by it.
import { answering } from './answer.js';
import type { SyncState } from './intent/coordinator.js';
import type { StoreEvent, StoreRequest } from './protocol.js';

/** What a {@link SyncStateFeed} reads: the store core's write-path coordinator fits as it is. */
export interface SyncStateSource<V> {
  subscribeSyncState(listener: (state: SyncState<V>) => void): () => void;
  syncState(): SyncState<V>;
}

/** The sync-state subscriptions of one store core; see {@link createSyncStateFeed}. */
export interface SyncStateFeed {
  /** Stop every subscription, for a `dispose` or a `wipe`: no `syncState` event follows. */
  close(): void;
  /** Answer a `subscribeSyncState` or an `unsubscribeSyncState` request. */
  handle(req: Extract<StoreRequest, { kind: 'subscribeSyncState' | 'unsubscribeSyncState' }>): void;
}

/**
 * Answer the tabs' sync-state subscriptions from `source`, the coordinator the core booted, through
 * the core's `emit`. A store core creates it once its coordinator is booted, passes it every
 * `subscribeSyncState` and `unsubscribeSyncState` request, and closes it when it disposes of or
 * wipes the store. A second subscribe with an id already subscribed answers with the current state
 * again and keeps one subscription.
 */
export function createSyncStateFeed<V extends object>(
  source: SyncStateSource<V>,
  emit: (event: StoreEvent) => void
): SyncStateFeed {
  const subscriptions = new Map<string, () => void>();
  return {
    handle(req) {
      const { subscriptionId } = req;
      if (req.kind === 'unsubscribeSyncState') {
        subscriptions.get(subscriptionId)?.();
        subscriptions.delete(subscriptionId);
        return;
      }
      if (!subscriptions.has(subscriptionId)) {
        subscriptions.set(
          subscriptionId,
          source.subscribeSyncState((state) => emit({ kind: 'syncState', state, subscriptionId }))
        );
      }
      emit({ kind: 'syncState', state: source.syncState(), subscriptionId, ...answering(req) });
    },
    close() {
      for (const stop of subscriptions.values()) stop();
      subscriptions.clear();
    },
  };
}
