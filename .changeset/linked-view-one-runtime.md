---
'@statebloom/vite-hmr': patch
---

With a linked `@statebloom/view`, as in a workspace, `statebloomDefineViewHmr` no longer has Vite bundle a second copy of the runtime, so the snapshot of a running page shows its renders and signals (#704).
