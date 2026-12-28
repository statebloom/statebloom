---
'@statebloom/router': patch
---

`pathnameBase` of `matchRoutes` and `matchPath` never ends in a slash, except for the root `'/'`.
A nested index or splat route reported `'/ws/a/'`, so a link built from it had a double slash (#893).
