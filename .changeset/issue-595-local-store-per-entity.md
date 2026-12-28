---
'@statebloom/local-first': minor
---

`createLocalStore` keeps its writes apart by entity. A write no longer costs more with more other
entities in the store, and it re-runs only the readers of its entity. `log`, `logAt()`,
`projectionAt()` and `stepCount()` still follow every write.

When you upgrade:

- A `computed` or `effect` that reads `project(id)` is no longer re-run by a write to another
  entity. One that reads both `project(id)` and `log` or `stepCount()` runs twice for a write to
  that entity unless the write is inside `batch()`.
- `dispatch` and `update` throw when `meta.id` or the spec's `id` names an intent that is still in
  the log.
- A store without a server should call `resolve` for each write. The scaffold's example now does.
