# reference-consumer: proving `@statebloom/store` genericity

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

`createOptimisticStore` in the page → `runStoreCore` in the worker → `createStoreCore`, given the app's
`EntityOverlayDefinition`, `ProjectionDefinition` and, for `createHttpIntentSubmitPort`,
`EntityMutationAdapter`.

The app opens no engine and calls no coordinator. The store core boots the store, writes the sync feed,
sends the writes, answers the page and keeps its subscriptions up to date.

The page delivers the server's rows with `applyChanges`: an upsert older than the stored revision is
ignored, and a delete or reset removes rows. The core deletes the writes a batch confirms in the
transaction that stores it. A `snapshot-end` after the rows that follow a reset collects an acknowledged
create the snapshot did not deliver.

The page shows a rename in the frame it is made in, however busy the worker is. `bookmark-rows.ts` says how
a write changes a row on the page, and the worker's rows take over once they contain the write.

The store is in memory and belongs to one tab, one user (`userId`) and one workspace. A reload starts
empty and syncs again. `dispose()` closes it, at sign-out or when the user changes workspace.
`revokeWorkspace(workspaceId)` is for access that was withdrawn: it deletes the workspace's bookmarks, unsent
writes and conflicts from the open store.

## The boundaries

| File                    | Imports                                          | Role                                                                                                                                           |
| ----------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/bookmark-app.ts`   | `@statebloom/store`, `@statebloom/core` **only** | The app: overlay definition, adapter, commands and submit port. Uses the **stable public `.` barrel** exclusively.                             |
| `src/bookmark-rows.ts`  | `@statebloom/store` (types)                      | How the page shows its own writes at once. The page and the projection share it, and it brings no engine into the page.                        |
| `src/bookmark-store.ts` | `@statebloom/store` + `@statebloom/store/worker` | The store core: the projections, the table map and `createStoreCore`.                                                                          |
| `src/store.worker.ts`   | the same                                         | The store worker of a tab: `runStoreCore` with that core, and the HTTP transport.                                                              |
| `src/page.ts`           | `@statebloom/store`, `@statebloom/core`          | The page of the browser test: one tab that shows the bookmarks and the conflicts.                                                              |
| `src/in-process.ts`     | the same as the store                            | The page's handle and the worker's side in one process, for the tests that need no browser.                                                    |
| `src/fake-server.ts`    | `@statebloom/store` (types)                      | In-memory optimistic-lock + idempotent server (`MutationSender`) and its feed (`SyncSource`).                                                  |
| `src/feed.ts`           | `@statebloom/store` (types)                      | The sync source over HTTP, for the feed of `examples/reference-server`.                                                                        |
| `src/build-app.ts`      | none                                             | Builds the page and the worker for the browser tests.                                                                                          |
| `src/schema.ts`         | types only                                       | The consumer's own client DDL, its `bookmarks` table, and `entities`, the tables it writes to. The kernel creates `statebloom_intents` itself. |

`public-api-boundary.test.ts` checks that no module imports `@statebloom/store/internal` or any application
package, so the app uses no kernel internals.

`fake-server.conformance.test.ts` runs `expectSyncServer` of `@statebloom/testing` on the server through
those two seams, then on the same server with one fault at a time.

`reference-consumer.browser.test.ts` runs two tabs in Chromium, Firefox and WebKit. Each has a store of its
own, and a write in one reaches the other through the server. A second test stops the worker, renames a
bookmark and reads the new title from the frame painted next.

The page also runs against a real server over a database: give `open` its address.
[`examples/reference-server`](../reference-server) is that server and has the browser test.

## Run it

```bash
pnpm --filter reference-consumer test
```
