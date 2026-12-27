---
'@statebloom/view': patch
'create-statebloom': patch
---

The `grid-key-handler` latency gate around each `createVirtualList` and `createTable` key
press no longer throws `LatencyBudgetError`, whatever `setBudgetMode` says. Its time includes the
application's `onActivate`, `onSelect` and `onSelectionChange`, so a slow callback threw out of the
grid's keydown listener in development, under `PERF_STRICT=1` and on unbundled import-map pages. The
gate now reports its first overrun on each list as an `SB601` warning in development builds and
nothing in production. `setBudgetMode` and the `mode` option still govern the gates an application
calls itself. The `LatencyBudgetError` message and the `SB601` fix text, including the skill
checklist `create-statebloom` scaffolds, now name `setBudgetMode('lenient')`. (#69)
