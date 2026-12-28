---
'@statebloom/local-first': minor
---

**Breaking:** `PgliteEngine` has a new required method `read`, and the `engine.query` that `createStoreCore` gives a projection's `query` only reads (#718). `read` runs one statement in a read-only transaction and does not write to the data directory. PGlite does so after every statement, a `SELECT` included, and looks through every file of the store each time. Opening a subscription, `setWindow` and a re-read after a write no longer cost that; the write itself still does.

Migration: an object of your own that implements `PgliteEngine` needs `read`, which can pass its arguments on to the `read` of the engine it wraps. A projection whose `query` writes with `engine.query` now rejects: use `engine.exec` or `engine.transaction` for that statement. A wrapper that counted or logged the queries of projections in `query` does so in `read`.
