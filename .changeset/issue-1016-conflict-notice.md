---
'@statebloom/ui': minor
'@statebloom/store': minor
'@statebloom/testing': minor
---

New `conflictNotice()` and `<sb-conflict-notice>` list every write that lost against a newer version on the server, beside `rejectNotice()` (#1016). Each conflict shows the fields that differ, with the user's value and the server's, and two buttons. "Keep mine" calls your `keepMine`, which writes the change again at the server's revision, and clears the conflict once that write is stored. "Use theirs" takes the server's version. `fieldLabel` names a field and `formatValue` shows a value that is no text, such as a date. The texts are the `conflictNotice` group of the message catalog.

- `SyncState` has `conflicts`, so a page with the synced store can list them: `state.conflicts.map(resolveConflict)`.
- `ConflictResolution` has `change`, the whole change of the write that lost.
- `expectStoreCore` checks that a `syncState` event lists the conflicts.

**Breaking:** `SyncState` and the `state` of a `syncState` event require `conflicts`, and a complete `MessageCatalog` requires `conflictNotice`. Migration: a store core that uses `createSyncStateFeed` over the package's coordinator needs no change; a `SyncState` built by hand adds `conflicts: []`; a translation adds the group.
