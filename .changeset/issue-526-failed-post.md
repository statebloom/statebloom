---
'@statebloom/local-first': patch
---

A store handle request that the browser refuses to post to the worker, such as an `emit` whose change holds a function, now fails on its own (#526). `emit` threw instead of rejecting, and emitting a corrected write under the same id then waited forever. It rejects with `EmitError` (`failure` `'not-stored'`, the browser's error as `cause`), and the id can be emitted again. A failed `inspect` no longer takes the snapshot meant for the next call, and a failed `query`, `subscribe`, `syncState` or `subscribeSyncState` leaves no subscription behind.
