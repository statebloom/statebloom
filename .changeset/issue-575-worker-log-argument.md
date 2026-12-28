---
'@statebloom/local-first': patch
---

The store worker in the README passes the request kind to `console.error` as an argument instead of building it into the format string (#575). If you copied that worker, change the line.
