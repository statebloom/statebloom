# reference-server: a sync server for `@statebloom/store`

The server half of [`examples/reference-consumer`](../reference-consumer): the bookmark API of "Marks" over a
real database and HTTP. It shows one way to keep the rules of "The server is bring-your-own" in the
[README of `@statebloom/store`](../../packages/store/README.md#the-server-is-bring-your-own), and CI runs
`expectSyncServer` against it. It is an example to read and copy from. It is not published.

## What it is made of

| File               | Role                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `src/bookmarks.ts` | The tables, the transaction that judges and applies a write, and the feed's snapshot. Knows nothing of HTTP. |
| `src/server.ts`    | The routes, who may use a workspace, what a request may hold, and the status of each answer.                 |
| `src/main.ts`      | Starts it from the environment.                                                                              |

- **Database: SQLite, through `node:sqlite`.** It has transactions and keeps its data over a restart, which
  the rules need, and it comes with Node, so there is nothing to install. Node still marks the module as
  experimental and prints a warning. For another database, what counts is that `transact` is one transaction
  and that two writes to one row cannot both read its revision before one has stored a new one. SQLite takes
  one writer at a time; in PostgreSQL, read the row with `SELECT … FOR UPDATE`.
- **HTTP: `node:http`.** There are four routes, so a framework would hide more than it saves.

The app's side is in the reference consumer: `bookmarkAdapter` with `createHttpIntentSubmitPort` and
`toServerResult` as they are, and `src/feed.ts`, a `SyncSource` that reads the feed.

## Where each rule is kept

| Rule                                                               | Case of `expectSyncServer`                          | Code                                                                                                                                                |
| ------------------------------------------------------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| A row's revision starts at 1                                       | `revision-from-1`                                   | `insert` writes 1, and the `CHECK` of the `revision` column refuses anything lower.                                                                 |
| The revisions of an id go on when its row is created again         | left to you, tested in `server.conformance.test.ts` | `deleted_bookmarks` keeps the last revision of each deleted row, and `insert` writes the one after it.                                              |
| The answer has the revision the write produced                     | `revision-reported`                                 | `update … RETURNING *` in `judge`.                                                                                                                  |
| A stale write is a conflict with the current row                   | `stale-write`                                       | The comparison with `held.revision` in `judge`, inside `BEGIN IMMEDIATE`.                                                                           |
| An accepted `intent_id` is accepted again and applied once         | `repeat-accepted`                                   | `applied_intents` holds the revision each write produced. `transact` looks there first.                                                             |
| A conflict or a refusal is judged anew                             | `repeat-conflicting`                                | `transact` remembers accepted writes only.                                                                                                          |
| A refusal means that nothing was committed                         | `refusal-commits-nothing`                           | `judge` refuses before it writes. An error rolls the transaction back and is answered with a 500, so the client sends the write again under its id. |
| A delete is answered with a 204, and a stale one with a conflict   | `delete-accepted`, `delete-stale`                   | The `delete` branch of `judge`, and `sendAnswer`.                                                                                                   |
| The delete of a row that is gone is accepted                       | `delete-of-a-gone-row`                              | The branch of `judge` for a row that is not held.                                                                                                   |
| The feed delivers each change                                      | `feed-changes`, `feed-deletes`                      | `apply` tells the listeners once the transaction is committed.                                                                                      |
| `reset`, the snapshot, `snapshot-end`, then the changes made since | `snapshot-complete`, `snapshot-first`               | `follow` reads the rows and starts to listen in one turn of the event loop, and every write runs in a turn of its own.                              |
| The `intent_id` is stored in the transaction of its write          | left to you                                         | `transact`.                                                                                                                                         |
| An `intent_id` is remembered as long as a page may send it again   | left to you                                         | Nothing deletes from `applied_intents`. To limit its size, delete what is older than any page you expect to stay open.                              |
| No answer holds a row the user may not read                        | left to you, tested in `server.conformance.test.ts` | `handle` checks the token and the workspace before it reads the request, and `judge` treats a row of another workspace as one that does not exist.  |

## What it leaves out

- **More than one process.** The feed hears of the writes of its own process. With several, publish each change
  through the database (`LISTEN` and `NOTIFY` in PostgreSQL) or a queue, and keep the order: listen first, hold
  what arrives, read the snapshot, then send what is newer than it.
- **Resuming.** A feed that connects again gets the whole snapshot. For a large table, number the changes and
  let the client name the last one it has.
- **Sessions.** `TOKENS` stands in for them. Access is checked when a feed opens. A server that withdraws
  access also ends the open feeds of that user.

## Run it

```bash
pnpm --filter "reference-server..." run build
pnpm --filter reference-server test
```

To start it by itself:

```bash
cd examples/reference-server
TOKENS='{"secret":["11111111-1111-4111-8111-111111111111"]}' pnpm start
```

`reference-server.browser.test.ts` runs two tabs of the reference consumer against it in Chromium, Firefox and
WebKit. They share a write and settle a conflict. Then the server is killed, one tab goes on writing, and both
tabs have its writes once the server is back.
