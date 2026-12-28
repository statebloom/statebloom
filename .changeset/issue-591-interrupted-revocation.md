---
'@statebloom/local-first': minor
---

**Breaking:** a revocation that was interrupted or failed is finished by the next boot, and the store
handle says when one is done (#591). Before, a tab closed at the wrong moment left the data of a removed
collaborator readable, and the next boot could send their unsent writes.

- `revokeWorkspace` and `evictProject` first store a record of what is revoked, with the table map they
  were given. One transaction then deletes the data and the record. `bootCoordinator`, `upgradeSchema`
  and `discardStaleSchema` finish a record they find before anything else, also when the new schema has
  renamed the project column. `BootReport.revoked` lists what a boot finished.
- `StoreHandle.evict` and `StoreHandle.evictProject` return a promise. For a revocation it resolves once
  the data is gone from storage. It rejects with the new `EvictError`, whose `failure` is `'not-deleted'`
  or `'closed'`. A follower tab holds the revocation until a leader has done it, also after its promise
  has rejected.
- `store.evict(workspaceId, 'revoked', { erase: true })` also removes the data directory and closes the
  store, as `wipe()` does. For a project it rejects with `'erase-unsupported'`: revoke the project,
  `flush()`, `wipe()` and sync again.
- A write of the project emitted just before the revocation can no longer stay in the store.

Migration, in a store core:

- Replace `coordinator.evict(await evictProject(engine, projectId, scopedTables))` with
  `await evictProject({ coordinator, engine, projectId, scopedTables })`. The coordinator's `evict` and
  the types `EvictedWrites` and `EvictedEntity` are gone.
- Answer an `evict` or `evict-project` request that has a `requestId` with
  `emit({ kind: 'answered', requestId: req.requestId })` once it is done. Without it the promise of the
  tab does not settle.
- `discardStaleSchema` takes a whole `PgliteEngine` or `PgliteTransaction`.

Migration, on the page: handle the rejection of `evict` and `evictProject`. A failure is an unhandled
rejection otherwise.
