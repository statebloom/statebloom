---
'@statebloom/ui': minor
---

**Breaking:** `exports` lists the subpaths of the components, with `forms`, `merge`, `messages`, `pre-upgrade` and the stylesheets, and has no `./*` pattern any more (#773). Internal modules such as `@statebloom/ui/modifier-keys` or `@statebloom/ui/overlay-options` no longer resolve. Migration: import what you used from `@statebloom/ui` or from the subpath of a component.
