---
'@statebloom/local-first': patch
---

In `createMultiTabRuntime`, a leader whose own boot is refused, for its user or its schema version, closes its store core before the next tab leads. A core of your own that kept its engine open until the `dispose` request shared the `dataDir` with the next tab's core for a moment (#921).
