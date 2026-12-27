# reference-consumer: proving `@statebloom/local-first` genericity

A minimal, self-contained **second consumer** of the desktop-native core, which shows the kernel is
app-agnostic and not one application with the names filed off. It wires a **non-task** entity through the
full kernel path and exercises optimistic **create + edit + conflict** end-to-end.

> This is a fixture and example rather than a shipped product. It exists so a
> regression that re-couples the kernel to `tasks`/`comments` entities fails a test here.

## The app: "Marks", a bookmark manager

The entity is a `bookmark`, chosen to be unlike a `task`:

- scoped by **two** uuid columns (`workspace_id` **and** `folder_id`), not workspace+project;
- overlays two text columns (`title`, `url`) with an integer `sort_order` passthrough;
- speaks a **different** server envelope (`{ ok, bookmark: { rev } }` / `stale_revision`) than
  the `{ data: { revision } }` / `conflict.revision_mismatch` shape.

If the same generic engine drives this correctly, the seam is app-agnostic by config, not by luck.

## The path it exercises

`EntityOverlayDescriptor` → `optimisticEntity` overlay → `ProjectionDefinition` (registry) →
`EntityMutationAdapter` → `createHttpIntentSubmitPort` → `bootCoordinator` (`WritePathCoordinator`)
→ `createSyncBackSink` over `createBaseTableSink`.

The sync feed's rows reach the `bookmarks` table through `createBaseTableSink`: an upsert older
than the stored revision is ignored, and a delete or reset removes rows. `createSyncBackSink`
deletes the writes the batch confirms in the same transaction and then hands the batch to the
coordinator, so the table, the intent log and the coordinator's base agree. A
`snapshot-end` after the rows that follow a reset collects an acknowledged create the snapshot
did not deliver.

The store is booted for the signed-in user (`userId`). A store of another user refuses the boot
with `StoreOwnerError`, and a store a newer version of the app wrote refuses it with
`SchemaDowngradeError`; the app turns both into a notice (`bootFailureNotice`). The boot's
`onBootReport` says how many stored changes could not be restored and went to the kernel's intent
quarantine (`unrestoredNotice`). The facade's `wipe()` (`wipeStore`) clears the store on sign-out
so the next user starts empty. The facade's
`evict(reason)` handles both reasons to leave a workspace: `'teardown'` (the coordinator's
`evictWorkspace`) keeps the unsent writes for the next boot, `'revoked'` (`revokeWorkspace`) deletes
them with the workspace's bookmarks.

## The two boundaries

| File                   | Imports                                                        | Role                                                                                                                                                                                                                |
| ---------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/bookmark-app.ts`  | `@statebloom/local-first`, `@statebloom/core` **only**         | The app: descriptor, adapter, commands, and the create/edit/conflict write path. Uses the **stable public `.` barrel** exclusively.                                                                                 |
| `src/bookmark-host.ts` | `@statebloom/local-first` + `@statebloom/local-first/internal` | The composition root: opens the PGlite engine and authors the Kysely overlay projection through the documented `@statebloom/local-first/internal` seam, as an application's own store worker and projections would. |
| `src/fake-server.ts`   | `@statebloom/local-first` (types)                              | In-memory optimistic-lock + idempotent server (`MutationSender`), so the loop runs headless.                                                                                                                        |
| `src/schema.ts`        | —                                                              | The consumer's own client DDL, its `bookmarks` table, and `entities`, the tables it writes to. The kernel creates `intents` itself.                                                                                 |

`public-api-boundary.test.ts` checks that `bookmark-app.ts` never imports
`@statebloom/local-first/internal` or any application package, so the app uses no kernel internals.

## Run it

```bash
pnpm --filter reference-consumer test
```
