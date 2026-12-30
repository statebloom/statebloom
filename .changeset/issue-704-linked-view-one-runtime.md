---
'@statebloom/vite-plugin': patch
---

With a linked `@statebloom/view`, as in a workspace, `statebloom` no longer has Vite bundle a second copy of the runtime, so the snapshot of a running page shows its renders and signals (#704).
