---
'@statebloom/local-first': minor
---

**Breaking:** a local store now holds one workspace, as it belongs to one user (#952). The first boot
records its `workspaceId` in `statebloom_meta` beside the user. A later boot of the same user for another
workspace on that `dataDir`, and a second tab that joins with another one, fail with the new
`StoreWorkspaceError` before any stored write is loaded or sent, and delete nothing. Such a boot read the
other workspace's rows before. A store core reports it as an `error` event whose `context.failure` is
`STORE_WORKSPACE_FAILURE` (`'store-workspace'`). Two spellings of one UUID are one workspace. When the user
differs too, the error is still `StoreOwnerError`. `takeOver` does not take over the user's own store of
another workspace. A store without a recorded workspace takes that of its next boot. A `dataDir` the library
names and a `memory://` store are one for each workspace, and are not affected.

`claimStoreOwner(engine, userId, workspaceId, takeOver)` takes the workspace as its third argument and
checks both.

Migration: leave `dataDir` out of `createStore`, or name one for each workspace. Pass the `workspaceId` of
the boot to `claimStoreOwner`, before the schema of a takeover. In a worker that drives its core without
`createMultiTabRuntime`, report a `StoreWorkspaceError` as you report a `StoreOwnerError`.
