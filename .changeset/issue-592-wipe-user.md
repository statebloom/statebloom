---
'@statebloom/local-first': minor
---

`wipeUser(userId)` removes every store of a user from the browser at sign-out, of all workspaces (#592).
`wipe()` on a store handle still removes that one store.

- Call it in the page, with or without an open store, then `destroy()` the page's own handle. Every open
  tab of the user gets `'store-wiped'` and closes. Tabs and stores of other users stay as they are.
- It also removes a store whose every boot fails, such as one that another major version of Postgres wrote.
- When a store could not be removed, it rejects with `WipeUserError`: `failure` is `'stores-left'` and
  `left` says how many. The next call finishes the removal, and so does the next boot of that store.
- It leaves a `dataDir` you named alone until a boot of it has gone through, because the store may be
  another user's. It does not reach `memory://` stores, nor those of a worker without
  `createMultiTabRuntime`.
- `listStores()` returns the stores of the origin with `dataDir`, `workspaceId`, `state` and `hasOwner`,
  and no user id.
- A store that the engine could not open no longer keeps its data directory open. `wipe()` and
  `removeDataDir` failed on it until the tab closed.

**Breaking,** for a `StoreRegistry` of your own, which tests of a store worker pass to
`createMultiTabRuntime`: it has two more methods, `list` and `markUser`, and `write` resolves with whether
it stored the entry. Migration: let `write` change nothing and resolve `false` when the entry it would
replace has another `storeId`, or is `'wiping'` and the new one is not.
