---
'@statebloom/vite-plugin': patch
---

Deleting or renaming a module under `src/` while the dev server runs no longer shows an `ENOENT`
error overlay; the page reloads or updates as it does without the plugin (#890).
