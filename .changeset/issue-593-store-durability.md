---
'@statebloom/local-first': minor
'@statebloom/ui': minor
---

The store handle of `createStore` says whether the browser may delete the store:

- `store.durability()` answers `'persistent'`, `'best-effort'` or `'memory'`.
- `store.requestDurability()` asks the browser to keep the data. Nothing asks without this call, and no
  write waits for the answer.
- `store.created` is `true` when the boot made the store. Compare it with what your server knows to
  notice that the browser cleared the data.

`syncStatus` and `<sb-sync-status>` take a `durability` option. With `'best-effort'` or `'memory'` the
offline text says that the browser may delete the changes. The `offline` message now gets a second
argument, `mayBeDeleted`: an application that replaces it may want to say the same.

A store core of your own may set `created` on its `ready` event.
