---
'@statebloom/store': minor
'@statebloom/core': minor
'@statebloom/testing': minor
'@statebloom/ui': minor
'@statebloom/devtools': patch
'create-statebloom': patch
---

**Breaking:** each operation of `@statebloom/store` has one name on the page, in the worker and in the pure functions
(#847).

| Old                                                                      | New                                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `resolveConflict` of the store handle and of the coordinator             | `clearConflict`, as on `createLocalStore`                          |
| the message `resolveConflict`                                            | `clearConflict`                                                    |
| the function `resolveConflict`, `ConflictResolution`                     | `describeConflict`, `ConflictView`                                 |
| `LocalStore.dispatch`                                                    | `emit`, as on the other stores                                     |
| `createIntent`                                                           | `appendIntent`                                                     |
| `LocalStore.resolve`                                                     | `applyServerResult`                                                |
| `cancel`                                                                 | `abandonIntent`                                                    |
| `StoreAdmin.evict`, the message `evict`                                  | `revokeWorkspace`                                                  |
| `StoreAdmin.evictProject`, the message `evictProject`                    | `revokeProject`                                                    |
| `EvictError`, `EvictFailure`                                             | `RevokeError`, `RevokeFailure`                                     |
| `WritePathCoordinator.evict`                                             | `revoke`                                                           |
| `projectEvictionOrder` of `/store/internal`                              | `projectRevocationOrder`                                           |
| `EvictScopedTables`, `EvictProjectScopedTables` of `/internal`           | `RevokeScopedTables`, `RevokeProjectScopedTables`                  |
| `evictProject`, `EvictProjectOptions` of `@statebloom/store/internal`    | `revokeProject`, `RevokeProjectOptions`                            |
| `WritePathCoordinator.gc`                                                | `collectGarbage`                                                   |
| `currentRevision`, `currentValue` of a `ServerResult` and `readConflict` | `serverRevision`, `serverValue`                                    |
| `ConflictError.actualRevision` of `@statebloom/core`                     | `serverRevision`                                                   |
| `overlayTable` of `SyncBackSinkOptions` and `SyncBackSinkEntry`          | `baseTable`                                                        |
| `createDispatchingSubmitPort`, `HttpSubmitPortOptions`                   | `createDispatchingIntentSubmitPort`, `HttpIntentSubmitPortOptions` |
| `loadSchema`, `loadSchemaBoot`, `loadDeferredIndexes`                    | `applySchema`, `applyBootSchema`, `createDeferredIndexes`          |
| `TraceSettings`                                                          | `TraceOptions`                                                     |
| `EntityOverlayDescriptor`                                                | `EntityOverlayDefinition`                                          |

The `store` of `conflictNotice` in `@statebloom/ui` has `clearConflict` for every store, and may have `adoptConflict`.
Migration: rename as in the table.
