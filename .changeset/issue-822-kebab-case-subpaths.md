---
'@statebloom/ui': minor
'create-statebloom': patch
---

**Breaking:** the subpaths `@statebloom/ui/emptyState` and `@statebloom/ui/errorState` are `@statebloom/ui/empty-state` and `@statebloom/ui/error-state` (#822), like the tags `sb-empty-state` and `sb-error-state`. The exported names are unchanged. Migration: change the import path.
