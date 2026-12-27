---
'@statebloom/local-first': patch
---

A query over `optimisticEntity` no longer slows down with every row times every unsent write (#554). It used to collect the unsent writes again for each row of the table before it sorted and limited them; it now does so once per query. The rows are the same. Reading a single row by its id now also collects every unsent write, so that read costs a little more when many are waiting.
