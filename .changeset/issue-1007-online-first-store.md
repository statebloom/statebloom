---
'@statebloom/local-first': minor
---

**Breaking:** the synced store is online-first: its database is in the memory of the page's worker, and nothing is written to browser storage (#1007). A reload starts empty and syncs again from your server, and every tab has a store of its own. Unsent writes are kept and sent again through a disconnect while the page is open. ADR-0042 has the reasons.

- `createStore` has no `dataDir`. `ClientSchema` has no `version`.
- `StoreHandle.onRole` is gone, because no tab leads.
- `StoreHandle.evict(workspaceId)` has one meaning, that access to the workspace was withdrawn, and no `reason`. The type `EvictReason` is gone. To leave a workspace or sign out, call `destroy()`.
- `loadIntents`, `loadConflicts`, `loadRejects`, `discardStaleSchema`, `stampSchema`, `readSchemaVersion` and the type `StaleSchemaCheck` are gone, because a boot never meets earlier data.
- `bootCoordinator` needs `schema`, and `openEngine` takes no `dataDir`.
- The `ready` event has no `warm`.

`runStoreCore`, new in `@statebloom/local-first/internal`, runs a store core in a worker: `const handle = runStoreCore(createCore, (event) => self.postMessage(event))`. `WorkerLike` accepts a platform `Worker` as it is, without a cast. The package no longer depends on Zod.

Migration: delete `dataDir`, `version` and the `onRole` listener, and pass each message of the page to the function `runStoreCore` returns. Start a sync feed in every tab. An application that has to keep unsent writes over a reload stores them itself.
