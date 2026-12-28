---
'@statebloom/router': patch
'@statebloom/local-first': patch
---

No change in behavior. A route pattern with many slashes now compiles in linear time, and the multi-tab leader passes the request kind to `console.error` as an argument instead of building it into the format string.
