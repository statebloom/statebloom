---
'@statebloom/local-first': minor
---

**Breaking:** the store handle says when a revocation is done (#591).

- `StoreHandle.evict` and `StoreHandle.evictProject` return a promise. It resolves once the data is gone
  from the store. It rejects with the new `EvictError`, whose `failure` is `'not-deleted'` or `'closed'`.
- A write of the project emitted just before the revocation can no longer stay in the store.

Migration, in a store core:

- Replace `coordinator.evict(await evictProject(engine, projectId, scopedTables))` with
  `await evictProject({ coordinator, engine, projectId, scopedTables })`. The coordinator's `evict` and
  the types `EvictedWrites` and `EvictedEntity` are gone.
- Answer an `evict` or `evict-project` request that has a `requestId` with
  `emit({ kind: 'answered', requestId: req.requestId })` once it is done. Without it the promise of the
  page does not settle.

Migration, on the page: handle the rejection of `evict` and `evictProject`. A failure is an unhandled
rejection otherwise.
