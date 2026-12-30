---
'@statebloom/store': minor
---

**Breaking:** a store belongs to one user (#19). `StoreOptions.userId` is required, and the worker's `boot` request carries `userId`. A `setAuth` for another user is refused and never reaches the submit port: `onWorkerError` reports `context.failure` `STORE_OWNER_FAILURE` (`'store-owner'`), and the store keeps the credentials it had. Before, one user's unsent writes could be sent under another user's session.

`createSyncedStore` now rejects when no `ready` arrives within the new `StoreOptions.bootTimeoutMs` (default 60 000 ms), where before it waited without limit. The `WritePath.flush` documentation no longer says a flush is a no-op until `setAuth`: the core's submit port decides what a submit without credentials does.

Migration: pass the signed-in user's id as `userId` to `createSyncedStore`. When the user signs out, `destroy()` the store and create a new one, with a new worker, for the next user.
