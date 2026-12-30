---
'@statebloom/router': minor
'create-statebloom': minor
---

`startRouter()` runs the router loop in one call: it mounts each route's view, moves focus, announces
and titles the page and follows links. A route's `lazy` loads its module on demand (#708).
