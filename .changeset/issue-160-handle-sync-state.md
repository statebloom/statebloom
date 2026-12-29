---
'@statebloom/local-first': minor
'@statebloom/ui': minor
---

The worker store handle can now say where the writes stand, so a worker-tier page renders `rejectNotice` and `syncStatus` from the handle alone, without `inspect()` (#160). `StoreHandle.subscribeSyncState(listener)` delivers a `SyncState` (`pending`, the number of writes the server has not confirmed; `rejects`, as `listRejects()` lists them; `retrying`, as `listRetrying()` lists them) once the store core answers and after each change, and `StoreHandle.syncState()` reads it once. Delivery stops when the listener is unsubscribed and when the store closes; a waiting `syncState()` then rejects. The write-path coordinator has the same read: `syncState()`, and `subscribeSyncState(listener)`, which calls the listener after each change. `createSyncStateFeed` (`@statebloom/local-first/internal`) answers the new `subscribeSyncState` and `unsubscribeSyncState` requests in a store core with `syncState` events.

**Breaking:** `StoreRequest` has two new kinds, `subscribeSyncState` and `unsubscribeSyncState`, and `StoreEvent` a new kind, `syncState`; `WritePathCoordinator` has the new members `syncState` and `subscribeSyncState`. Migration: a store core creates `createSyncStateFeed(coordinator, emit)` once its coordinator is booted, passes it every `subscribeSyncState` and `unsubscribeSyncState` request, and calls its `close()` on `dispose`; an object written by hand to stand in for a `WritePathCoordinator` adds the two members.

`@statebloom/ui`: `syncStatusState` takes `pending`, a count, in place of `intents`, so a sync state fits as `syncStatusState({ online, ...state })`. `SyncStatusSource` is now a type alias that requires one of `intents` and `pending`.
