---
'@statebloom/store': patch
---

Three defects found in the review of the store (#692):

- A subscription could get rows of a revoked project or workspace after `evictProject` or `evict` had
  resolved, from a query that was under way during the eviction.
- A write whose integer id was spelled `08` was deleted from the store by the eviction of its project, stayed in
  memory and was still sent.
- A conflict whose server row held U+0000 or half a surrogate pair could not be stored. The write was sent
  again at every `flush`, and no write behind it was sent.
