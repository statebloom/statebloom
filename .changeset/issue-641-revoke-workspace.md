---
'@statebloom/local-first': minor
---

**Breaking:** revoking a workspace is one call, `revokeWorkspace`
(`@statebloom/local-first/internal`), and one transaction (#641). It took two before, and two mistakes
went unnoticed:

- A table the host forgot to list kept its rows. It is now a `RevokeWorkspaceError` with `failure`
  `'unlisted-table'`, and nothing is deleted. List a table that is not scoped to the workspace with
  `null`.
- A workspace id in upper case or without hyphens left the unsent writes in the store. It now matches,
  and the id of another workspace is an error, `'other-workspace'`.

Migration, in a store core:

- For an `evict` request, replace `coordinator.evictWorkspace(id, reason)` and
  `evictWorkspace(engine, id, tables)` with
  `revokeWorkspace({ coordinator, engine, schema, scopedTables, workspaceId })`. Neither
  `evictWorkspace` exists any more.
- An `IntentPersistence` of your own needs no `removeByWorkspace`.
