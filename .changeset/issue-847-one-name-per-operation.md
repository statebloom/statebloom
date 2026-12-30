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
| `StoreAdmin.evict`, the message `evict`                                  | `evictWorkspace`                                                   |
| `evictProject`, `EvictProjectOptions` of `@statebloom/store/internal`    | `revokeProject`, `RevokeProjectOptions`                            |
| `WritePathCoordinator.gc`                                                | `collectGarbage`                                                   |
| `currentRevision`, `currentValue` of a `ServerResult` and `readConflict` | `serverRevision`, `serverValue`                                    |
| `ConflictError.actualRevision` of `@statebloom/core`                     | `serverRevision`                                                   |
| `overlayTable` of `SyncBackSinkOptions` and `SyncBackSinkEntry`          | `baseTable`                                                        |
| `createDispatchingSubmitPort`, `HttpSubmitPortOptions`                   | `createDispatchingIntentSubmitPort`, `HttpIntentSubmitPortOptions` |
| `loadSchema`, `loadSchemaBoot`, `loadDeferredIndexes`                    | `applySchema`, `applyBootSchema`, `createDeferredIndexes`          |
| `TraceSettings`                                                          | `TraceOptions`                                                     |
| `EntityOverlayDescriptor`                                                | `EntityOverlayDefinition`                                          |

`StoreAdmin.evictProject` keeps its name: the page evicts, and the store core revokes. The README says what each deletes.
The `store` of `conflictNotice` in `@statebloom/ui` has `clearConflict` for every store, and may have `adoptConflict`.
Migration: rename as in the table.
