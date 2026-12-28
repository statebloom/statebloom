---
'@statebloom/local-first': patch
---

The worker store is marked experimental: `createStore`, the coordinator, sync, eviction and `/internal`.
A new version may discard the local store. `createLocalStore` is not experimental. The package README,
"The worker store is experimental", says what may change and which unsent writes survive.
