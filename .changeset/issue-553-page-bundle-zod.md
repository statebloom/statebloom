---
'@statebloom/store': patch
---

A page bundle that imports `createSyncedStore` no longer includes Zod, which it never used: about 7 kB
gzipped instead of 100 kB (#553).
