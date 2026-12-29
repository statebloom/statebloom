---
'@statebloom/store': minor
---

A large snapshot is written with one statement for each 2,000 of its rows, in place of one for each row (#740). The table ends with the same rows as before.

**Breaking:** `PgliteTransaction` has no `copyFrom`, which nothing used. Migration: in a store core of your own, write many rows with one `INSERT` of several rows.
