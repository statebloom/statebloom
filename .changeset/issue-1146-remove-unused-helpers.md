---
'@statebloom/core': minor
'@statebloom/router': minor
'create-statebloom': patch
---

**Breaking:** `isOk`, `isErr`, `unwrapOrThrow` and `listRoutePaths` are removed (#1146). Migration: test `result.ok`, which narrows the type; where a boundary must throw, write `if (!result.ok) throw new Error(result.error.message, { cause: result.error.cause })`; walk your `RouteObject[]` to list its paths.
