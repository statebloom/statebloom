---
'@statebloom/local-first': minor
---

**Breaking:** `StoreHandle.setAuth` refuses credentials whose `workspaceId` is not the store's (#986), as
it refuses those of another user. The store keeps the credentials it had, and `onWorkerError` reports
`context.failure` `STORE_WORKSPACE_FAILURE` (`'store-workspace'`), in the tab that leads, in the others
and with a `createStoreCore` that runs without `createMultiTabRuntime`. Before, they were accepted and the
store's writes were sent with them. Two spellings of one UUID are one workspace. When the user differs too,
the failure is still `'store-owner'`.

Migration: pass `setAuth` the `userId` and `workspaceId` you gave to `createStore`. A store core of your own
that gets its requests without `createMultiTabRuntime` compares both.
