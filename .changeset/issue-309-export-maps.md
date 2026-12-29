---
'@statebloom/core': patch
'@statebloom/store': patch
'statebloom-lint-preset': patch
'@statebloom/observe': minor
---

`require()` now resolves `@statebloom/core` and `statebloom-lint-preset/oxlint/preset.js`, as `import` does (#309).

**Breaking:** `@statebloom/observe` has an `exports` map, so only the package root can be imported. Migration: replace an import of a `@statebloom/observe/dist/...` file with an import from `@statebloom/observe`.
