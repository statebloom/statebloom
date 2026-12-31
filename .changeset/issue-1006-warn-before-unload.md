---
'@statebloom/store': minor
---

`createSyncedStore` has the browser ask before the tab closes, reloads or leaves the page while a write has no
answer from the server, because an unsent write ends with the page. `warnBeforeUnload: false` turns it off.
