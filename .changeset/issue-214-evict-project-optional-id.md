---
'@statebloom/store': minor
---

**Breaking:** a `direct` or `via-pivot` entry of `ProjectScopedResolution` must set `idColumn`, which is now `string | null` and no longer defaults to `'id'`. `evictProject` no longer fails on a project-scoped table with no id column, such as a `(task_id, user_id)` follower table. The entity key is now opt-in: a `direct` or `via-pivot` entry contributes entities (and unsynced-create conditions) only when it names an `idColumn`, instead of defaulting to `'id'`. Entries with `idColumn: null` are still deleted. Migration: add `idColumn: 'id'` (or the table's key column) to each `direct` and `via-pivot` entry whose rows the intent log writes to, and `idColumn: null` to link tables with no single id column (#214).
