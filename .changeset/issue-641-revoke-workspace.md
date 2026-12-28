---
'@statebloom/local-first': minor
---

**Breaking:** revoking a workspace is one call, `revokeWorkspace`
(`@statebloom/local-first/internal`), and one transaction (#641). It took two before, so a tab closed
between them left the workspace's rows readable, and three mistakes went unnoticed:

- The rows of a table that an earlier schema version defined and the current one does not stayed.
  Such a table is now dropped.
- A table the host forgot to list kept its rows. It is now a `RevokeWorkspaceError` with `failure`
  `'unlisted-table'`, and nothing is deleted. List a table that is not scoped to the workspace with
  `null`.
- A workspace id in upper case or without hyphens left the unsent writes in the store. It now matches,
  and the id of another workspace is an error, `'other-workspace'`.

A store written before the library recorded its tables, holding one that nothing accounts for, keeps
that table, loses the rest and rejects with `'unknown-table'`: call `wipe()`.

Migration, in a store core:

- For an `evict` request with `reason` `'revoked'`, replace
  `coordinator.evictWorkspace(id, 'revoked')` and `evictWorkspace(engine, id, tables)` with
  `revokeWorkspace({ coordinator, engine, schema, scopedTables, workspaceId })`. The function
  `evictWorkspace` is gone.
- For any other `evict` request call `coordinator.evictWorkspace(id)`. The `reason` argument is gone.
- `wipeStore` takes no `workspaceId`. It is one transaction too: if it fails, the unsent writes are
  still there.
- An `IntentPersistence` of your own needs no `removeByWorkspace`.
