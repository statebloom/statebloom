---
'@statebloom/local-first': minor
---

**Breaking:** the optional `@electric-sql/pglite` peer is `^0.6.0`, and 0.5 is no longer accepted (#271, #651). PGlite 0.6 runs Postgres 19 and cannot open a persistent `dataDir` that 0.5 (Postgres 18) wrote: `openEngine` rejects and leaves the directory as it was. Migration: install `@electric-sql/pglite` 0.6. If you have a store that 0.5 wrote, let `flush` send its unsent writes and call `wipeUser(userId)`, or `removeDataDir` for a `dataDir` you named, before you upgrade.
