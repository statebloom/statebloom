---
'@statebloom/local-first': patch
---

`evictProject` works in a store with a table or column name that holds a quote (#792). The schema accepts such a name, but the eviction built invalid SQL from it and rejected with `EvictError` `'not-deleted'` every time, so a project could not be revoked there.
