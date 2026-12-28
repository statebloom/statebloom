---
'@statebloom/local-first': minor
---

`createStore` has the browser ask before the tab closes, reloads or leaves the page while a write has no
answer from the server. It is on for a `memory://` store, whose unsent writes end with the page, and off for
one that keeps them. `warnBeforeUnload` sets it either way.
