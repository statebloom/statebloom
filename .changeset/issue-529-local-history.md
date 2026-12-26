---
'@statebloom/local-first': patch
---

The newest step of a `createLocalStore` history shows the same field values as `project()` (#529).

- `projectionAt` and `logAt` show a write whose ack repeats or goes below the revision already held.
  In `logAt`, such an intent carries a `serverRevision` one above the history's base row.
- `historyLimit` no longer drops an edit still queued behind an unacknowledged create. The history
  stays over the limit until one of them settles.
- `adoptConflict` leaves the history as it is when the live base refuses the server row as older.
- A step that ages out moves the history's base row to the revision its ack reached.
