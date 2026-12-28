---
'@statebloom/local-first': minor
---

**Breaking:** the library now names the data directory of a store, and a tab that was asleep during a
sign-out can no longer open the wiped store again (#643).

- `createStore({ userId, worker, workspaceId })` without a `dataDir` opens an `idb://` directory with
  a random name. The next boot of that user and workspace opens the same one. This needs a worker that
  uses `createMultiTabRuntime`. Migration: remove a `dataDir` you built from a user id. The new store
  starts empty and syncs from the server, so send unsent writes first, then call
  `removeDataDir(oldDataDir)`. Keep `dataDir` for `memory://` and for special cases, such as another
  backend.
- `createMultiTabRuntime` keeps a registry of the stores in browser storage, in an IndexedDB database
  named `statebloom-registry`. No user id is in it, or in any database, directory, lock or channel name
  the library chooses. It holds a salted hash of the user id. The salt is stored beside it, so someone
  who already knows a user id can check it against the hash.
- A tab that gets the lead after a wipe it has not heard of receives `'store-wiped'`, opens nothing and
  sends nothing it held.
- A wipe that was cut short is finished by the next boot of the store, before anything is opened.
- A held `wipe()` now also removes a store that cannot be opened, when the registry names the user who
  signs out as its owner.
- Where the browser blocks IndexedDB, `createStore` rejects with the new `StoreRegistryError`
  (`failure` `'store-registry'`) and opens nothing. Boot with `memory://` if the application should go
  on without storage.
- `/internal` exports `TabRequest`, the type of a message from the page to its worker. It is a
  `StoreRequest` whose `boot` may have no `dataDir`. `WorkerLike.postMessage` and
  `MultiTabRuntime.handleTabRequest` take it. A worker that hands requests straight to its store core
  still needs a `dataDir`; `openEngine` rejects a boot without one.
