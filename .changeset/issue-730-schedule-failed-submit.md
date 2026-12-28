---
'@statebloom/local-first': patch
---

A write listed by `listRetrying()` always has a flush scheduled (#730). When one submit threw while the server answered others, the write was listed as retrying, and `syncStatus` said "Trying again", but nothing sent it until the application's next `flush`. The coordinator now flushes it itself after 2 s. A write whose submit throws while every other one throws too is no longer listed: the device looks offline, and the application's flush on reconnect sends it, as before.
