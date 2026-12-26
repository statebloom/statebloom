---
'@statebloom/local-first': patch
---

`removeDataDir` and `StoreHandle.wipe()` no longer delete a store nested inside the directory they remove (#509). Removing `memfs2opfs://notes` deleted all of `notes`, `memfs2opfs://notes/archive` and its unsent writes included; it now deletes only the files Postgres keeps there, and the directory only when that leaves it empty. When a nested store sits under a name the store uses itself, such as `memfs2opfs://notes/base` or `opfs-ahp://notes/data`, the removal rejects and deletes nothing. It rejects too for a `memfs2opfs://` directory that has such names but no `PG_VERSION`, which an interrupted first boot can leave.
