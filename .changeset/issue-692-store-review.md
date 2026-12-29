---
'@statebloom/store': minor
---

Defects found in the review of the store (#692):

- A subscription could get rows of a revoked project or workspace after `evictProject` or `evict` had
  resolved, from a query that was under way during the eviction, or in `createOptimisticStore` from a write
  made right after it. Both now resolve once the open subscriptions have been read again.
- A write whose integer id was spelled `08` was deleted from the store by the eviction of its project, stayed in
  memory and was still sent.
- A conflict whose server row held U+0000 or half a surrogate pair could not be stored. The write was sent
  again at every `flush`, and no write behind it was sent.
- The eviction of a project left the writes to the project's own row once the feed had taken that row away.
- The rows of a link table that takes writes stayed in the coordinator's memory after an eviction, as did the
  writes to them.
- A create made again after it could not be stored dropped a stored edit of the same row that wrote other keys.
  The edit now stays and is sent after the create.
- The eviction of a project deleted an unsent create of another project when an earlier create of the same row
  named the revoked one. The newest create of a row now decides.
- It also deleted the writes to a row that is in no project any more, when an earlier conflict had named the
  revoked one.
- And the conflicts of tables with `project: null`, whichever project was revoked.
- An `emit` repeated after its write had been replaced and collected was stored as a new write, which could
  overwrite the newer one without a conflict. A repeated id is now ignored while the page is open.
- An unsent write that came back because its replacement could not be stored was sent after a newer one, and
  overwrote it without a conflict, when a `flush` ran meanwhile. Only a store core of your own could meet this.
- The eviction of the workspace dropped the coordinator's rows of tables with `workspace: null`, which the store
  keeps.
- An attempt at a write could end a delay, or the wait for the user, that a later attempt had got.
- With `createLocalStore`, a write made on the row of a conflict ("keep mine") left the other fields of the old
  row at the new revision, so the next edit could overwrite the server's without a conflict. Such a write now
  makes the server's row the base.
- `adoptConflict` of `createLocalStore` brought back a row that had been deleted after the conflict.
- With two stores in one page, the browser no longer asked before the page unloads once one of them had its
  answers. It also stopped asking when the worker did not answer in time and still had the write.

**Breaking**, for a store core of your own: a `pivot-endpoints` entry of `ProjectScopedResolution`
(`@statebloom/store/internal`) must set `idColumn`. Migration: name the id column of a link table that takes
writes, and `null` for any other.
