---
'@statebloom/ui': minor
---

`conflictNotice()` and `<sb-conflict-notice>` say that the user deleted what the server changed when a conflict has `op: 'delete'` and there is no `describe` (#1024). The text is `conflictNotice.deleteConflict` in the message catalog, and `ConflictNoticeConflict` has an optional `op`.

**Breaking:** a complete `MessageCatalog` requires `conflictNotice.deleteConflict`. Migration: a translation adds that entry.
