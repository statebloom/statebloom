# reference-consumer: proving `@statebloom/local-first` genericity

A minimal, self-contained **second consumer** of the desktop-native core, which shows the kernel is
app-agnostic and not "the host app with the names filed off". It wires a **non-task** entity through the
full kernel path and exercises optimistic **create + edit + conflict** end-to-end.

> This is a fixture/example, not a shipped product. Nothing in the host app depends on it. It exists so a
> regression that re-couples the kernel to the host app's `tasks`/`comments` entities fails a test here.

## The app: "Marks", a bookmark manager

The entity is a `bookmark`, chosen to be unlike a `task`:

- scoped by **two** uuid columns (`workspace_id` **and** `folder_id`), not workspace+project;
- overlays two text columns (`title`, `url`) with an integer `sort_order` passthrough;
- speaks a **different** server envelope (`{ ok, bookmark: { rev } }` / `stale_revision`) than
  the host app's `{ data: { revision } }` / `conflict.revision_mismatch`.

If the same generic engine drives this correctly, the seam is app-agnostic by config, not by luck.

## The path it exercises

`EntityOverlayDescriptor` → `optimisticEntity` overlay → `ProjectionDefinition` (registry) →
`EntityMutationAdapter` → `createHttpIntentSubmitPort` → `bootCoordinator` (`WritePathCoordinator`)
→ `createSyncBackSink`.

The store is booted for the signed-in user (`userId`). A store of another user refuses the boot
with `StoreOwnerError`, which the app turns into a notice (`bootFailureNotice`), and the facade's
`wipe()` (`wipeStore`) clears the store on sign-out so the next user starts empty.

## The two boundaries

| File                   | Imports                                                        | Role                                                                                                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/bookmark-app.ts`  | `@statebloom/local-first`, `@statebloom/core` **only**         | The app: descriptor, adapter, commands, and the create/edit/conflict write path. Uses the **stable public `.` barrel** exclusively.                                                                                       |
| `src/bookmark-host.ts` | `@statebloom/local-first` + `@statebloom/local-first/internal` | The composition root: opens the PGlite engine and authors the Kysely overlay projection through the documented `@statebloom/local-first/internal` seam, as the host app's own `store.worker.ts` and `projection/*.ts` do. |
| `src/fake-server.ts`   | `@statebloom/local-first` (types)                              | In-memory optimistic-lock + idempotent server (`MutationSender`), so the loop runs headless.                                                                                                                              |
| `src/schema.ts`        | —                                                              | The consumer's own client DDL: the kernel `intents` log contract + its `bookmarks` table.                                                                                                                                 |

`public-api-boundary.test.ts` checks that `bookmark-app.ts` never imports
`@statebloom/local-first/internal` or any host app package, so the app uses no kernel internals.

## Run it

```bash
pnpm --filter reference-consumer test
```
