---
'@statebloom/router': minor
---

**Breaking:** renamed, with no alias (#840).

- `UrlCodec.unparse` is now `UrlCodec.serialize`.
- `UrlCodec.normalize` is now `UrlCodec.canonicalize`.
- `matchPath(path, end, pathname)` is now `matchPath(pattern, pathname)`, as in react-router: `pattern` is a path or `{ path, end }`, and `end` is `true` unless set.
- `RouteTransitionOutcome` is now `RouteTransitionResult`.
