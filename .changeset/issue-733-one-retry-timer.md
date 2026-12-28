---
'@statebloom/local-first': patch
---

A server that sheds many waiting writes no longer makes the coordinator scan its whole queue once per write (#733). It calls `scheduleRetry` once, for the earliest delay, instead of once per write, and looks writes up by id and by entity, so the work of a retry round grows with the number of writes and not with its cube. A `retry` verdict's delay counts from the end of the flush that got it, so writes shed together are sent again together.
