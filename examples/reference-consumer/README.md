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

`createOptimisticStore` in the page → `createMultiTabRuntime` in the worker → `createStoreCore`, given the app's
`EntityOverlayDescriptor`, `ProjectionDefinition` and, for `createHttpIntentSubmitPort`,
`EntityMutationAdapter`.

The app opens no engine and calls no coordinator. The store core boots the store, writes the sync feed,
sends the writes, answers the page and keeps its subscriptions up to date.

The page delivers the server's rows with `applyChanges`: an upsert older than the stored revision is
ignored, and a delete or reset removes rows. The core deletes the writes a batch confirms in the
transaction that stores it. A `snapshot-end` after the rows that follow a reset collects an acknowledged
create the snapshot did not deliver.

The page shows a rename in the frame it is made in, however busy the worker is. `bookmark-rows.ts` says how
a write changes a row on the page, and the worker's rows take over once they contain the write.

The store is booted for the signed-in user (`userId`). A store of another user refuses the boot
with `StoreOwnerError`, and a store a newer version of the app wrote refuses it with
`SchemaDowngradeError`; the app turns both into a notice (`bootFailureNotice`). The worker's
`onBootReport` says how many stored changes could not be restored and went to the kernel's intent
quarantine (`unrestoredNotice`). `wipeUser(userId)` removes the user's stores on sign-out, of every
workspace and in every tab.
`evict` handles both reasons to leave a workspace: `'teardown'` keeps the unsent writes for the next
boot, `'revoked'` deletes them with the workspace's bookmarks.

## The two boundaries

| File                    | Imports                                                        | Role                                                                                                                                |
| ----------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `src/bookmark-app.ts`   | `@statebloom/local-first`, `@statebloom/core` **only**         | The app: descriptor, adapter, commands and submit port. Uses the **stable public `.` barrel** exclusively.                          |
| `src/bookmark-rows.ts`  | `@statebloom/local-first` (types)                              | How the page shows its own writes at once. The page and the projection share it, and it brings no engine into the page.             |
| `src/bookmark-store.ts` | `@statebloom/local-first` + `@statebloom/local-first/internal` | The store core: the projections, the table map and `createStoreCore`.                                                               |
| `src/store.worker.ts`   | the same                                                       | The store worker of every tab: the multi-tab runtime around that core, and the HTTP transport.                                      |
| `src/page.ts`           | `@statebloom/local-first`, `@statebloom/core`                  | The page of the browser test: one tab that shows the bookmarks and the conflicts.                                                   |
| `src/in-process.ts`     | the same as the store                                          | The page's handle and the worker's side in one process, for the tests that need no browser.                                         |
| `src/fake-server.ts`    | `@statebloom/local-first` (types)                              | In-memory optimistic-lock + idempotent server (`MutationSender`).                                                                   |
| `src/schema.ts`         | types only                                                     | The consumer's own client DDL, its `bookmarks` table, and `entities`, the tables it writes to. The kernel creates `intents` itself. |

`public-api-boundary.test.ts` checks that `bookmark-app.ts` never imports
`@statebloom/local-first/internal` or any application package, so the app uses no kernel internals.

`reference-consumer.browser.test.ts` runs two tabs in Chromium, Firefox and WebKit. They share one store:
a write in the tab that follows is sent by the one that leads and shows in both, a conflict reaches both
without a request, and the tab that is left leads. A second test stops the worker, renames a bookmark and
reads the new title from the frame painted next.

## Run it

```bash
pnpm --filter reference-consumer test
```
