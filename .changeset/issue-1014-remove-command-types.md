---
'@statebloom/boundaries': minor
'@statebloom/store': minor
---

**Breaking:** the command types are removed from `@statebloom/boundaries` and `@statebloom/store` (#1014).
No application needed their shape. Migration: declare the type of your own commands.
