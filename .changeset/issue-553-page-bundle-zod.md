---
'@statebloom/local-first': patch
---

A page bundle that imports `createStore` no longer includes Zod, which it never used: about 7 kB
gzipped instead of 100 kB (#553).
