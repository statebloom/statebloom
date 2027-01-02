# @statebloom/store

`@statebloom/store` is the data layer: a store in the page's memory with optimistic writes that sync to a server.

It holds the local store handle, the projection registry, the optimism-as-join intent machine, the
write-path coordinator, the schema loader and sync. It contains no app-specific code, so any app
can build an optimistic write path on it.
[`examples/reference-consumer`](../../examples/reference-consumer) is one such app ("Marks", a
bookmark manager), built on this package alone.

The synced store is online-first. It shows a write at once, sends it through a brief disconnect and
reports a conflict. It writes nothing to browser storage, so a reload starts empty and syncs again: see
"What the store keeps, and how long".

Script on your origin can read the store. The
[threat model](https://docs.statebloom.dev/security/#local-data) says what is protected, what is not,
and what your server has to do.

## What the store keeps, and how long

`createSyncedStore` opens a database in memory, in a worker of the page. Every tab has a store of its own.

- **A brief disconnect loses nothing while the page is open.** Unsent writes stay in memory, keep showing,
  and are sent again (see "While the connection is down").
- **A reload starts empty.** The store syncs again from your server. A write the server has not answered
  is lost with the page. The browser asks the user first (see "When the user leaves with unsaved writes").
- **Nothing is written to browser storage**: no IndexedDB, no origin private file system, no
  `localStorage`. `online-first.browser.test.ts` checks it in Chromium, Firefox and WebKit, except for the
  private file system in WebKit, which Playwright's build does not let the test read.
- **Two tabs share nothing.** Each syncs from the server by itself, and a write in one reaches the other
  through the server. An application with many tabs open can share the connection to its server in a
  `SharedWorker` of its own.
- **Signing out is closing the store**: call `dispose()` (see "Users and sign-out").

## Three entry points

| Entry point                  | For                                                                                                                                                                                              | Stability                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@statebloom/store`          | Ordinary feature/write-path code: projection contracts, the intent machine, the write-path coordinator, `EntityMutationAdapter`, `optimisticEntity`, the schema loader, the store handles, sync. | Curated public API: a name changes with a changelog entry ([ADR-0040](../../adrs/0040-statebloom-changelog-and-pre-1-0-breaking-changes.md)). See [Maturity](#maturity). |
| `@statebloom/store/worker`   | The module of a store worker, beside the root entry: `createStoreCore`, `runStoreCore`, `createQueryBuilder` and their types.                                                                    | The same.                                                                                                                                                                |
| `@statebloom/store/internal` | The author of a store core of their own: `openEngine`, the boot timer, the windowed-delta differ, workspace and project revocation, the sync-state feed, tracing.                                | No promise of stability ([ADR-0044](../../adrs/0044-what-enters-the-public-api.md) §4).                                                                                  |

A name is on one entry. A worker that runs the default store core imports nothing from `/internal`.

`src/index.guard.test.ts` pins what the entries export: it fails when an export of the root names an app
entity, when one of the deliberately excluded adapters or sources returns, when `/worker` gains a name that
is not on its list, and when two entries have the same name.
The other two generic-core packages, `@statebloom/view` (signals + owned renderer) and `@statebloom/boundaries`
(boundary contract types), sit alongside this one; together the three form the whole kernel.

Compatibility and deprecation expectations for this entry-point table are defined in
[ADR-0040, the StateBloom changelog and breaking-change policy](../../adrs/0040-statebloom-changelog-and-pre-1-0-breaking-changes.md).

## External dependencies

The kernel's external runtime dependencies match `package.json`:

- **PGlite** (`@electric-sql/pglite`) — the local SQL engine (`engine.ts`, behind `@statebloom/store/worker`).
  An **optional peer dependency** (`^0.6.0`): only the boot of a store core loads it, so
  install it yourself (`npm i @electric-sql/pglite`) if you have a store worker; the root entry (`createLocalStore`,
  the intent machine) never does and `npm i @statebloom/store` does not install it.
- **Kysely** (`kysely`) — typed query building (`client-db.ts`, behind `@statebloom/store/worker`).

Sibling workspace dependencies (`@statebloom/core`, `@statebloom/observe`, `@statebloom/boundaries`) supply common types, observability hooks, and boundary contracts.

## In-memory store: `createLocalStore`

`createLocalStore<V>(options)` keeps an intent log in memory, with no worker, database or sync, and
reconciles it with `project(entityId)`. Its readers subscribe to reactive cells that
`signalFactory` creates, and `signalFactory` is required. This package does not depend on
`@statebloom/view`, so it cannot create a signal itself:

```ts
import { createLocalStore } from '@statebloom/store';
import { computed, signal } from '@statebloom/view';

const store = createLocalStore<Todo>({ signalFactory: signal });
const title = computed(() => store.project(id)?.value.title);
store.update(id, { title: 'Write the docs' }); // `title` and any template reading it re-run
```

With `signal`, a `computed`, an `effect` or a `defineView` template that reads `project(id)`
re-runs after each write to that entity. One that reads `log`, `logAt()`, `projectionAt()` or
`stepCount()` re-runs after every write. An effect that reads both runs once for each, unless the
write is inside `batch()`. Without signals, pass `plainSignalFactory`,
which this package exports: it holds the log without tracking reads, so read the store through
`subscribe(listener)`, which every store has. A `computed` over a `plainSignalFactory` store never
re-runs. `createLocalStore` throws a `TypeError` when `signalFactory` is missing.

`update` uses `crypto.randomUUID`, which browsers offer only in a
[secure context](https://developer.mozilla.org/docs/Web/Security/Secure_Contexts): HTTPS, or
`http://localhost`. On any other host pass an id of your own as `meta.id`.

Other options: `base` seeds authoritative rows (one UUID in two spellings is one row, so a `base` with
both throws), `historyLimit` caps the time-travel history
(`stepCount()`, `logAt()`, `projectionAt()`) at a whole number of steps, and `entityTable` is the table the store's intents
name (default `'local'`). Set it to a table of your schema when the intents move on to the synced
store, which refuses any other.

**A store without a server should call `applyServerResult`** for each write, with an `ack`:
`store.applyServerResult(id, { kind: 'ack', serverRevision, rebaseSiblings: true })`, where `serverRevision`
counts up for each entity. The write is then folded into the entity's row and leaves `log`. A write
that nothing answers stays in the log and in memory.

A write needs an id of its own: `update` and `emit` throw for one that a write in `log` or in the time-travel
history has. When a listener of `subscribe`, or an effect that reads the store, throws during a write, the error
is logged with `console.error`, and the write and the other listeners are not affected. Inside `batch()` the
effects run when the batch ends, so there the error comes from `batch()`.

The store keeps a copy of the `change`, under the rule of the synced store (see "While the connection is
down"): a field that holds `undefined` is left as it was, and `update` and `emit` throw for a value JSON cannot
store, such as a `Date`.

The work of `update`, `applyServerResult` and `project` grows with the unsettled writes of their entity alone.
The number of other entities does not add to it. `log` and the argument of `subscribe` list every entity, so they are built
when they are read, once per write. `historyLimit` unset keeps that true: with a limit, a write may
search the history for the step to drop.

## Tracing across the worker boundary

`createSyncedStore({ …, trace: {} })` traces the boundaries the page crosses with `traced()` from
`@statebloom/observe`: boot (with the worker's `createBootTimer` phases as child spans), intent emit,
sync send and ack, store query, projection frame delivery (queue time is the wait for the frame), and
the other requests it posts. Each span's context rides on the request as its optional `trace` field
(`encodeTraceContext`); the page's spans land in `trace.buffer` (a fresh buffer by default), and
`inspect()` merges them into the snapshot's `traces`, each span once, also when the page and a core in the
same realm share one buffer. Omit `trace`, or pass `enabled: false`, and each
call site costs one null check; with `enabled` omitted, the dev/production gate of `traced()` applies.
A `newId` of your own returns letters, digits and `_`, or a UUID: a worker's spans do not join the trace
of any other id.

A worker joins the trace with `createStoreCore`'s `trace` option, whose spans the snapshot of
`inspect()` holds beside the page's. That snapshot shows entity ids, audit labels, intent ids and
subscription ids as tags such as `‹entity 1›`, which stay the same until the store is opened again,
since an id can be personal data. Projection names and statuses stay readable. `createStoreCore`'s
`showRawIds: true` shows the ids: set it in development only. A core of your own is wrapped at its factory:
`withTracing((emit, begin) => createCore(emit, begin), { sink })` (from
`@statebloom/store/internal`) opens a `worker/<kind>` span for each request as a child of the
request's `trace`, hands the core that span's context as the request's `trace`, and stamps the
events the core emits for it, so the page's handling of a reply joins the same trace. The core calls
`begin(req)` (`BeginRequest`) when it starts a request and runs the request it returns; the span
opens there, and its `queuedMs` is the wait since the request reached `handle`. A request the core
never begins has no span. The write-path coordinator takes `trace` too: its persist and submit spans
are children of the context the intent was emitted with (`NewIntent.trace`), kept in memory, so a
write flushed later still joins the trace of the action that made it. The submit's `queuedMs` is
the intent's wait since its emit or its last requeue, and the persist's is its wait behind earlier
emits' writes. Every wait is read on the span `clock` of the realm that queues the work. Work still
waiting has no span yet, so both queues also sample their length as a gauge (`recordGauge`) each
time it changes: `worker/queued` counts the requests given to `handle` and not yet begun, and
`intent/queued` the intents in `queued` status, an offline backlog included.

While the store traces, its handle carries the settings its spans use as `store.trace` (absent
otherwise, so with `trace: {}` in production too), and code beside the store records into the same buffer.
`traceNetwork(store.trace)` is how a sync adapter records the inbound network: `request('snapshot')` per fetch, the stream's
connected time from `connected`, `alive` (a heartbeat), `dropped` and `stopped`, and each connect or
reconnect, its wait to connect as `queuedMs`, from `connecting` and `refused`. Every span is
`sync/<op>`, and a failure is an error of kind `sync` with a fixed message (`stream dropped`,
`connect refused` or `request failed`). The `reason` the adapter passes is the error's `cause`,
which the trace event leaves out, so a server's answer that quotes user data stays out of the trace.

A missing or malformed `trace` yields no parent and never throws (`traceParent`).

## Boot timing

A store core times its boot with `createBootTimer` (from `@statebloom/store/internal`): it
marks `engine-ready` when the engine is open, `schema-loaded` when the boot schema is applied and
`first-query` when the first query has returned, then sends `finish()`'s `BootTiming` (each phase's
time since the timer started, and `totalMs`) as the `ready` event's `timing`. `createStoreCore` marks the
first two. The package sets no boot budget: your schema, engine and the devices you target decide what a
boot should cost, so measure them and check the timing in your core.

```ts
import { createBootTimer } from '@statebloom/store/internal';

const BUDGET_MS = 2000; // measured for this application, not a default

const timer = createBootTimer();
// … open the engine, then timer.mark('engine-ready'); apply the schema, then
// timer.mark('schema-loaded'); run the first query, then timer.mark('first-query').
const timing = timer.finish();
emit({ kind: 'ready', timing });
if (timing.totalMs > BUDGET_MS) {
  console.warn('[store] boot over budget', timing.phases, timing.totalMs);
}
```

## A store worker

The synced store runs in a worker. `createStoreCore`, from
`@statebloom/store/worker`, is everything such a worker needs but the parts that are yours: the
schema, the tables, the projections and the way a write reaches your server. This is a complete one, for
an application with notes. Its schema:

```ts
// schema.ts
import type { ClientSchema } from '@statebloom/store';

export const schema = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);`,
} satisfies ClientSchema;
```

And its worker:

```ts
// store.worker.ts
import {
  createHttpIntentSubmitPort,
  optimisticEntity,
  type EntityMutationAdapter,
  type EntityOverlayDefinition,
  type ProjectionDefinition,
} from '@statebloom/store';
import {
  createQueryBuilder,
  createStoreCore,
  runStoreCore,
  type StoreRequest,
} from '@statebloom/store/worker';
import { schema } from './schema.js';

interface NoteRow {
  id: string;
  optimistic: boolean;
  title: string;
}

const overlay: EntityOverlayDefinition<never> = {
  baseTable: 'notes',
  passthroughTypes: {},
  scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' }],
};

// What the page subscribes to: store.source<{ limit: number }, NoteRow>('notes').
const notes: ProjectionDefinition<{ limit: number }, NoteRow> = {
  name: 'notes',
  tables: ['notes'],
  async query(engine, { limit }, { start, end } = { start: 0, end: limit }) {
    const qb = createQueryBuilder<object>();
    const shown = qb
      .selectFrom(
        optimisticEntity(qb, overlay, ['title'])
          .$castTo<NoteRow & { deleted_at: string | null }>()
          .as('t')
      )
      .where('t.deleted_at', 'is', null);
    const page = shown
      .select(['t.id', 't.title', 't.optimistic'])
      .orderBy('t.title')
      .orderBy('t.id')
      .limit(end - start)
      .offset(start)
      .compile();
    const total = shown.select((eb) => eb.fn.countAll<number>().as('n')).compile();
    const { rows } = await engine.query<NoteRow>(page.sql, page.parameters);
    const counted = await engine.query<{ n: number }>(total.sql, total.parameters);
    return { count: Number(counted.rows[0]?.n ?? 0), rows, start };
  },
  rowEq: (a, b) => a.id === b.id && a.title === b.title && a.optimistic === b.optimistic,
};

// How this server takes a write and answers it.
const mutation: EntityMutationAdapter = {
  createPath: (workspaceId) => `/workspaces/${workspaceId}/notes`,
  updatePath: (workspaceId, id) => `/workspaces/${workspaceId}/notes/${id}`,
  readRevision: (body) => (body as { revision?: number }).revision,
  readConflict(body) {
    const { current } = body as { current?: { revision: number } };
    return current && { serverRevision: current.revision, serverValue: current };
  },
};

const createCore = createStoreCore({
  projections: [notes],
  schema,
  submit: (session) =>
    createHttpIntentSubmitPort<{ title: string; workspace_id: string }>({
      mutation,
      async send({ body, method, path }) {
        const auth = session.auth(); // what the page gave to store.setAuth
        if (auth === undefined) throw new Error('not signed in yet'); // the write stays queued
        const response = await fetch(`${auth.apiBaseUrl}${path}`, {
          body: JSON.stringify(body),
          headers: { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' },
          method,
        });
        const { status } = response;
        // A 204, the answer to a delete, has no body to parse.
        return { body: status === 204 ? undefined : await response.json(), status };
      },
      workspaceId: session.workspaceId,
    }),
  tables: {
    notes: { columns: ['title'], overlay, project: null, workspace: 'workspace_id' },
  },
});

const handle = runStoreCore(createCore, (event) => self.postMessage(event));

self.onmessage = (e: MessageEvent<StoreRequest>) => handle(e.data);
```

`runStoreCore` hands the page's requests to the core in the right order (see "What a sync holds up"),
answers the liveness `ping` and reports a request that failed (see "When a request fails").
[`examples/reference-consumer`](../../examples/reference-consumer) is this wiring for another
application, with a browser test.

### The page

Every tab starts its own worker from that file:

```ts
// start-store-worker.ts, in a Vite application
import workerUrl from './store.worker.ts?worker&url';

// A page that enforces Trusted Types starts a worker only from an address a policy made. This policy
// makes one address. TypeScript's DOM types do not have `trustedTypes`.
type ScriptUrls = { createScriptURL: (url: string) => string };
const { trustedTypes } = globalThis as {
  trustedTypes?: { createPolicy: (name: string, rules: ScriptUrls) => ScriptUrls };
};
const policy = trustedTypes?.createPolicy('store-worker', {
  createScriptURL(url) {
    if (url !== workerUrl) throw new TypeError(`${url} is not the store worker`);
    return url;
  },
});

export const startStoreWorker = (): Worker =>
  new Worker(policy?.createScriptURL(workerUrl) ?? workerUrl, { type: 'module' });
```

```ts
// page.ts
import { createSyncedStore } from '@statebloom/store';
import type { schema } from './schema.js';
import { startStoreWorker } from './start-store-worker.js';

const store = await createSyncedStore<keyof typeof schema.entities>({
  userId,
  worker: startStoreWorker(),
  workspaceId,
});

startSync(store); // yours: reads the server's feed into store.applyChanges
```

`?worker&url` makes Vite bundle the module as a worker and gives its address, in the dev server and in
a build. Do not write `new Worker(new URL('./store.worker.ts', import.meta.url))`: under
Trusted Types it throws in Chromium, Firefox and WebKit, and Vite finds the worker only in that exact
form, so the address cannot go through a policy there. Name the policy in the page's `trusted-types`
directive (see "Content-Security-Policy").

`createSyncedStore` rejects at once when the worker's script fails to load or throws, with the browser's event
as the error's `cause`. A `createSyncedStore` that rejects, for that, for an `error` of the store or after
`bootTimeoutMs` (60 s by default), terminates its worker. To try again, call it with a new worker
(`client.boot-failure.test.ts`).

It also rejects, with a `RangeError`, for a number it cannot use. `bootTimeoutMs` and `watchdog.intervalMs`
are above 0 and at most 2,147,483,647 ms (about 24.8 days), the longest a timer can wait. So `Infinity` is
refused: for no limit in practice, give that number. `watchdog.missThreshold` is a whole number from 1, or
`Infinity` to never report a worker that stopped answering.

### The table map

`tables` has an entry for every table of the schema. What the sync feed writes, what the coordinator
takes over from it and what a revocation deletes are derived from the one entry, so they cannot
disagree.

| Field            | What it says                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `columns`        | The columns the feed delivers. The id, the revision and every column the other fields name are added.                                                                                             |
| `workspace`      | The column with the workspace id, or `null` for a table that is not scoped to the workspace.                                                                                                      |
| `project`        | How a row belongs to a project, or `null`: `'self'` for the table of projects, `{ column }`, `{ column, through }` by way of another table, or `{ columns, through }` for a table of links to it. |
| `overlay`        | The definition the table's projections pass to `optimisticEntity`.                                                                                                                                |
| `idColumn`       | The key column, where neither the schema's `entities` nor the overlay names it and it is not `id`.                                                                                                |
| `revisionColumn` | The version column, where the overlay does not name it and it is not `revision`.                                                                                                                  |

A comment that belongs to the project of its task is
`project: { column: 'task_id', through: 'tasks' }`, where `tasks` has `{ column: 'project_id' }`.
`workspace` and `project` have no default: a table left out of a revocation would keep rows the user may
no longer read. A map that leaves out a table, or contradicts the schema or an overlay, fails the boot
with `ClientSchemaError`. Once the tables are created, the core compares them with the map. The boot also
fails for:

- a table in the database that the map does not list, an `UNLOGGED` one included;
- a column that the map or an overlay names and the table does not have. An overlay without
  `deletedColumn` names `deleted_at`;
- an id column that is neither the primary key nor `UNIQUE` by itself;
- a column without a default that the entry does not name, since a sync would drop the server's value.
  `deleted_at` alone may be left out, for a feed that sends a `delete` when a row is deleted;
- `workspace: null` on a table whose overlay has the scope column `workspace_id`, since a revocation would
  leave its rows;
- a `workspace` column that is not `NOT NULL`, since a revocation would leave a row that names no workspace;
- a column that refers to another table by `through`, whose type Postgres cannot compare with that table's id,
  such as `text` with `uuid`: every revocation of a project would fail;
- a foreign key.

### When a query runs again

The core runs the query of an open subscription again after a write, an answer of the server, a delayed
retry, a synced batch or a revocation, whether or not a page asked for it. A projection that lists its
`tables` is run only when one of them changed. List the base table of each overlay it reads, and `statebloom_intents`
only if the query reads that table itself. A projection without `tables` is run after every change. One with
`tables: []` says that its rows depend on no table, so no write, answer or sync runs it again. A revocation
runs the query of every open subscription again, whatever its `tables` list. A name the schema does not define
fails the boot.

The page first gets the whole window, then what changed in it. Changes made while a query runs are
read by one more run, and a synced batch by one run after its last row. These runs are apart from the
requests, so a write waits for one of them at most, however many subscriptions have changed. A write made
after a `subscribe` or a `query` waits for that one too, since the page's requests are handled in order.
When a query fails, the page keeps the window it has, `onWorkerError` gets an error with
`context.failure` `'projection'`, and the next change runs the query again. So does a `setWindow`, also
for the window asked for last.

`setWindow(start, end)` on a source reaches the projection's `query` as its third argument. It is posted at
the next animation frame, once, with the latest window asked for (`client.source.test.ts`, suite "setWindow
is posted once per frame"), and one that waits in the worker is replaced by a later one. So a scroll
leaves no queue of windows nobody will see. When a source has several subscriptions, `setWindow` is for the
newest one that is still open. A projection of `kind`
`'coordinator'` gets the store's `WritePathCoordinator`, for a list such as the writes to one row that
wait for an answer, which are in no table of yours. `setWindow` does nothing on it: the list is in memory
already, so the page gets all of it. The conflicts are in the sync state already: see
"Showing it to the user".

### Show a write in the same frame

`emit` posts the write to the worker, and the new rows come back when the worker has stored it and read the
projection again. A worker that is busy makes the page wait. `createOptimisticStore` is `createSyncedStore` for a
page that does not want to: it applies a write to the rows on the page before the next paint, and hands
them back to the worker as soon as the worker's rows contain the write. A page that uses `createSyncedStore`
loads none of this.

Say how a write changes a row, in a module that imports types only, so that it does not bring the engine
into the page:

```ts
// note-rows.ts
import type { OptimisticProjection } from '@statebloom/store';

export interface NoteRow {
  id: string;
  optimistic: boolean;
  title: string;
}

export const noteRows: OptimisticProjection<NoteRow, { title: string }> = {
  name: 'notes', // the projection
  optimistic: {
    apply: (row, { title = row.title }) => ({ ...row, optimistic: true, title }),
    key: (row) => row.id,
    table: 'notes',
  },
};
```

The page passes it on, and uses the store as before:

```ts
// page.ts
import { createOptimisticStore } from '@statebloom/store';
import { noteRows } from './note-rows.js';
import type { schema } from './schema.js';
import { startStoreWorker } from './start-store-worker.js';

const store = await createOptimisticStore<keyof typeof schema.entities>({
  optimistic: [noteRows],
  userId,
  worker: startStoreWorker(),
  workspaceId,
});
```

Spread the same object into the worker's `ProjectionDefinition`, `{ ...noteRows, tables, query, rowEq }`.
The boot fails with `ClientSchemaError` when `table` is missing from the schema's `entities` or from the
projection's `tables`. It also fails when the page's object does not match the worker's: the worker has no
projection of that `name`, has it without `optimistic`, or has it for another `table`. A name that the page
lists twice is refused too. A write the server refused could otherwise stay on the page.

- **`table` and `key`** say which writes a row takes: those with this `entityTable`, whose `entityId` is
  the key of the row. A write to another table with an equal id leaves it alone. Two spellings of one UUID
  are the same key. One entity may show in several rows, and `key` returns `null` for a row without one. A
  projection has one such table: writes to the other tables it joins show when the worker answers.
- **`apply`** returns a new row that equals what the query will give, for a change it can work out from the
  row alone. It returns `row` itself for any other, and the row then stays as it is until the worker
  answers.
  - Set only the columns the projection passes to `optimisticEntity` as overlaid. The query shows an edit
    of a `passthrough`, scope, text or instant column only once the server's row has it, so the page would
    show the value and then lose it again.
  - Give them the form the query does. An overlaid column is text: a number `3` in the change is `'3'` in
    the row.
  - Leave out counts, joined columns, and values derived by a rule that only the SQL knows. A column that
    follows from the others in the row, such as a label made of two of them, may be set.
  - Set values and do not add to them. `apply` runs again on every row the worker sends while the write is
    unanswered, and that row may contain the change.
  - Do not change `row` or `change`. When `apply` or `key` throws, the error is logged and the row stays as
    the worker sent it.
- **Only rows on the page change.** A write that creates a row, moves it in the order, or takes it into or
  out of a filter does so when the worker answers. `count` stays the worker's too.
- **When it ends.** Each write is kept until the worker's rows contain it, so the answer to the first of two
  writes does not undo the second, and a later write from elsewhere replaces both. When `emit` rejects, for
  whatever reason, the row goes back to what the worker sent. A write the server refuses later comes
  back as an ordinary change of the row.
- **When it shows.** The subscriber is called in a microtask after `emit`. A write made in a
  `requestAnimationFrame` callback is therefore painted in that same frame. The deltas of the worker still
  arrive once per frame.

`optimistic-store.test.ts` plays each way the page and the worker can disagree, and compares their rows. A
browser test of [`examples/reference-consumer`](../../examples/reference-consumer) stops the worker and
reads a rename from the next painted frame, in Chromium, Firefox and WebKit.

### What else it does

- `flush` does not hold up the requests behind it while the server answers.
- A large `applyChanges` does not hold up a write or a query (see "What a sync holds up").
- `setAuth` for another user or workspace than the store's is refused (see "Users and sign-out").
- `trace: {}` traces the requests and the write path (see "Tracing across the worker boundary").
- `openEngine` replaces how the engine is opened, for a store that starts from a dump or for a query of
  your own beside the core. The boot fails with `ClientSchemaError` when the dump holds a write in
  `statebloom_intents`: nothing could settle it, so it is neither loaded nor deleted. Make the dump while that
  table is empty: every write is answered and its row synced, and no conflict or refusal waits. The boot also fails when a table of the dump lacks a column
  of your schema, or when the dump has a table that `tables` does not list.
- `onSubmitError`, `retryAttemptCap`, `scheduleRetry` and `submitTimeoutMs` are passed to
  `bootCoordinator`. `createStoreCore` throws a `RangeError` for a `submitTimeoutMs` that is not above 0 and
  at most 2,147,483,647 ms, and for a `retryAttemptCap` that is neither a whole number from 1 nor
  `Infinity`, which never gives a write up.

### Submit ports by table

An application with several APIs gives each table its port with `createDispatchingIntentSubmitPort`:
`createDispatchingIntentSubmitPort(tasks, { comments })` sends the writes to `comments` through one port and
all others through the first. The port does not know the tables of your schema, so with a misspelt name in the
second argument the writes to that table go through the first port as well.

### What a sync holds up

A click does not wait for a sync. The engine runs one transaction at a time, so `runStoreCore` and the
core share the work out:

- **Two lanes.** One lane is for the page: writes, dismissals, subscriptions, windows and
  reads. The other is for `applyChanges` and `flush`. Each lane runs one request at a time, in the order
  they arrived. The page's lane goes first, except that a `flush` waits for the writes made before it.
- **Alone.** `setAuth`, `revokeWorkspace`, `revokeProject` and `dispose()` wait for both lanes, and what
  comes after them waits for them. So no write or batch moves across a revocation.
- **Chunks.** The core stores a batch in transactions of at most 2,000 rows (`SYNC_CHUNK_ROWS`). A write
  that arrives meanwhile is stored after the current one, also when small batches wait behind each other.
  `applyChanges` resolves after the last.
- **A fair share.** While requests of the page keep coming, one chunk runs after every 32 of them, so
  the feed goes on.

A snapshot of 50,000 rows takes 26 transactions, one more than its rows need, and one statement in each to
write 2,000 rows, or a few for a table with more than 30 columns. A table never shows half a
snapshot: when the rows after a `reset` are more than one chunk, they go to a table of the library's own,
`statebloom_staged_rows`, and the last transaction puts them in place of the old ones. This happens at
the `snapshot-end`, or at the end of a batch without one. When a transaction fails before that, the
table keeps the old rows, complete. A batch without a `reset` shows chunk by chunk, and one that fails
halfway keeps the chunks it has stored. In both cases, deliver the batch again. After the revocation of a
project a table can need a snapshot instead (see "Start the feed again").

What a page can notice: a query made right after an `applyChanges` that was not awaited can run before
the batch. Await `applyChanges` to read its rows. A `subscribe` whose `unsubscribe` arrives before it has
run is dropped.

### When a request fails

`runStoreCore` goes on with the next request after one the core rejected, and tells the page with an
`error` event of fixed text, since the message of an error may quote user data. The page's promise
rejects: `emit()` with `EmitError`, `revokeWorkspace()` and `revokeProject()` with `RevokeError`, and
`applyChanges()`, `query()`, `syncState()` and `inspect()` too. `onWorkerError` hears of every failure,
with a `context.failure`:

| `context.failure`                    | What failed                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| `'request'`                          | A request. `context.request` is its kind, and `context.intentId` the write's id. |
| `'projection'`                       | The query of an open subscription, run again after a change.                     |
| `'store-owner'`, `'store-workspace'` | A `setAuth` for another user or workspace than the store's.                      |
| `'client-schema'`                    | The boot: a mistake in the schema or the table map (`ClientSchemaError`).        |
| `'wasm-blocked'`, `'wasm-download'`  | The boot: PGlite could not start (see "Content-Security-Policy").                |

`createSyncedStore` rejects when the boot fails. The last two rows are errors of the package, and it rejects with
the same class.

### A core of your own

`StoreCore` is the interface between `runStoreCore` and a core. An application the default core does not
fit writes its own, from the parts `@statebloom/store/internal` exports. `StoreCore`, `StoreRequest`, `StoreEvent`
and `runStoreCore` are in `@statebloom/store/worker`. The documentation of `StoreCore.handle` lists
the rules it has to keep. `expectStoreCore` of `@statebloom/testing` checks them against a real engine:

```ts
// store-core.test.ts
import { expectStoreCore, scriptedSubmitPort } from '@statebloom/testing';
import { it } from 'vitest';
import { createCore } from './store-core.js'; // yours: (emit, submit) => StoreCore

const workspaceId = '7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b';

it('keeps the rules of a store core', () => {
  const submit = scriptedSubmitPort<{ title: string }>(); // in place of your server
  return expectStoreCore((emit) => createCore(emit, submit), {
    boot: { userId: 'user-1', workspaceId },
    // A write and a synced batch that each change the projection's window.
    emit: {
      auditLabel: 'note.create',
      change: { title: 'Written here', workspace_id: workspaceId },
      entityId: '00000000-0000-4000-8000-000000000001',
      entityTable: 'notes',
      expectedRevision: 0,
      id: '00000000-0000-4000-8000-000000000002',
      op: 'create',
      createdAt: 1,
    },
    projection: { name: 'notes', params: { limit: 10 } },
    submit,
    sync: {
      changes: [
        {
          op: 'upsert',
          row: {
            id: '00000000-0000-4000-8000-000000000003',
            revision: 1,
            title: 'Synced',
            workspace_id: workspaceId,
          },
        },
      ],
      table: 'notes',
    },
  });
});
```

It throws an error that lists every rule the core breaks. It checks that a `setAuth` for another user or
workspace is refused. It asks for a `flush` with no write to send, and for one that sends the write of `emit`:
the core serves a read while the server is slow, and answers the `flush` once the server has. So let
`createCore` take the submit port, and give it `submit`.

What the two lanes of `runStoreCore` may do to your core:

- `handle` may be called for a write, a dismissal, a subscription, a window or a read while a `sync` or
  a `flush` has not resolved. It is never called for two requests of one lane at once. `boot`, `setAuth`,
  `revokeWorkspace`, `revokeProject` and `dispose` come alone.
- A write may reach the core before a batch that was posted first. The write carries its own revision, so
  the server decides as it would have.
- Every answer needs the `requestId` of its request. `expectStoreCore` asks for a write during a `sync`
  and checks both answers.
- `handle` gets a second argument, a function to await between two transactions of a `sync`. Pass it on:
  `await sink.applyChanges(req.table, req.changes, betweenChunks)`, where `sink` is what
  `createSyncBackSinks` makes over `createBaseTableSink`. A core that ignores it may let a write wait for
  the whole batch.

A core that cannot do two things at once can queue its requests itself, in the order it gets them.

A page made with `createOptimisticStore` goes on applying a write until a `delta` names it in `writes`. Send
one to each open subscription whose query reads the write, after the query has run, and without a `delta`
field when the window is the same. `expectStoreCore` checks that the write it makes is named. The `boot` of
such a page lists its projections in `optimistic`, each with its `name` and `table`. Reject the boot with a
`ClientSchemaError` when a projection of yours does not match.

A core of your own also compares the `userId` and `workspaceId` of `setAuth` with those its `boot` named.
When one differs it keeps the credentials it had and reports the error (see "Users and sign-out").

### The messages

A request of the page carries a `requestId`, and the event that answers it carries the same one. The
other events, such as the `delta` a sync causes, have none.

| Request                    | Answer                                                           |
| -------------------------- | ---------------------------------------------------------------- |
| `boot`                     | `ready`                                                          |
| `subscribe`                | the `delta` with the whole window                                |
| `setWindow`                | the `delta` it causes, or `answered` when the window is the same |
| `emit`                     | `emitted`                                                        |
| `sync`                     | `synced`                                                         |
| `inspect`                  | `inspection`                                                     |
| `subscribeSyncState`       | the first `syncState`                                            |
| `dispose`                  | `closed`, which ends every other request too and may name none   |
| the others                 | `answered`                                                       |
| any that the core rejected | `error`                                                          |

A `setWindow` that a later one replaced before it ran gets no answer, and neither does a `subscribe`
that its `unsubscribe` overtook. A `boot` is always first. A `delta` lists in `writes`
the ids of the writes its window now takes into account, and has no `delta` field when the window stayed
the same.

## Content-Security-Policy

The store worker runs under this policy, which is `STORE_WORKER_POLICY` in
`@statebloom/view/content-security-policy`:

```
Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; require-trusted-types-for 'script'; trusted-types 'none'
```

- `'wasm-unsafe-eval'` lets the browser compile PGlite, which is WebAssembly. The store does not need
  `'unsafe-eval'`.
- `connect-src` is for PGlite's own files, which the worker fetches, and for your server. Add the
  server's origin if it is another one.

The page needs no `'wasm-unsafe-eval'`. It needs the name of its worker policy beside lit-html's:
`trusted-types lit-html store-worker`. Every browser test of this package serves its page and worker
this way. `csp.browser.test.ts` boots a store in Chromium, Firefox and WebKit and checks that neither
policy is broken.

**A worker does not inherit the page's policy.** A worker started from a URL runs under the
`Content-Security-Policy` header on the response of its own script, so send that response the policy
above. A policy on the page alone does not restrict the worker. A server that sends the page's policy
with every file blocks the store, because the worker's response then has no `'wasm-unsafe-eval'`. A
worker started from a `blob:` or `data:` URL is the exception: it takes the policy of the page that
made it.

In a project from `create-statebloom`, `content-security-policy.ts` sends one policy with every
response. With a store worker, replace that file with this one. The browser marks the request for a worker's script
with `Sec-Fetch-Dest: worker` on HTTPS and on `localhost`:

```ts
// content-security-policy.ts
import {
  PAGE_POLICY,
  policyHeader,
  STORE_WORKER_POLICY,
} from '@statebloom/view/content-security-policy';
import type { Connect, Plugin } from 'vite';

const policy = {
  ...PAGE_POLICY,
  'trusted-types': [...PAGE_POLICY['trusted-types'], 'store-worker'],
};
const DEV_NONCE = 'vite-dev';
const devPolicy = { ...policy, 'style-src': [...policy['style-src'], `'nonce-${DEV_NONCE}'`] };

const send =
  (page: string): Connect.NextHandleFunction =>
  (req, res, next) => {
    const worker = req.headers['sec-fetch-dest'] === 'worker';
    res.setHeader('Content-Security-Policy', worker ? policyHeader(STORE_WORKER_POLICY) : page);
    next();
  };

export function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    config: (_config, { command, isPreview }) =>
      command === 'serve' && !isPreview ? { html: { cspNonce: DEV_NONCE } } : {},
    configureServer: ({ middlewares }) => void middlewares.use(send(policyHeader(devPolicy))),
    configurePreviewServer: ({ middlewares }) => void middlewares.use(send(policyHeader(policy))),
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: `/*
  Content-Security-Policy: ${policyHeader(policy)}

/assets/store.worker-*
  ! Content-Security-Policy
  Content-Security-Policy: ${policyHeader(STORE_WORKER_POLICY)}
`,
      });
    },
  };
}
```

The second rule of `_headers` is for Cloudflare Pages: two rules that match one file would otherwise
send both policies, and the browser enforces both. `!` removes the first. Netlify reads the same file,
but its documentation does not describe `!` or two rules for one file. There, list the paths of your
pages in place of `/*`, and check the header the worker's response gets.

Where the policy blocks WebAssembly, `openEngine` rejects with `WasmBlockedError`, whose `failure`
is `'wasm-blocked'`, before it opens anything. Its message is fixed and names the missing keyword.
Let the boot throw it: `runStoreCore` reports it, and `createSyncedStore` rejects with `WasmBlockedError`. The
same goes for `WasmDownloadError` (`failure` `'wasm-download'`), when `pglite.wasm` or `initdb.wasm` cannot be
loaded: the server does not have it, sends it as another type than `application/wasm` or breaks off, or the
device is offline. The message names the file, as does the error's `file`. The browser's own error is its `cause` in the worker only. After it, boot in a new worker.

An application's own `zod` schemas in the worker are not covered. Building an object schema with
`zod` tests once whether `eval` is allowed. Under this policy the browser reports a violation, and
Zod goes on without `eval`. `zod/mini` does not make that test.

## Users and sign-out

A store belongs to one user and holds one workspace: the `userId` and `workspaceId` given to
`createSyncedStore`. When the user signs out or changes workspace, close it:

```ts
await store.dispose();
```

`dispose()` closes the engine and terminates the worker, and the data goes with them, unsent writes
included. Send those first if the user wants to keep them: call `flush()` and wait until `syncState()`
reports no pending write. Another user, or another workspace, gets a new store with a new worker.

A store in another tab stays open. If signing out has to end it there too, tell your other tabs, for
example with a `BroadcastChannel` of your own, and call `dispose()` in each.

`setAuth` gives the store the credentials its submit port sends with, and must name the store's user and
workspace. For another user it is refused, and reported through `onWorkerError` with `context.failure`
`'store-owner'`. For another workspace the failure is `'store-workspace'`. The store keeps the
credentials it had. A UUID is the same workspace in upper case, without hyphens or in braces. Any other
id is compared as it is. `flush` does not wait for `setAuth`: the submit port decides what a submit
without credentials does.

`createLocalStore` has no owner and takes no `userId`. It ends with the page, or when nothing refers to it.

### When access is withdrawn

A revocation happens when your application asks for it, so it reaches a device that is connected.

- **The page asks** to revoke a workspace or a project, with `store.revokeWorkspace(id)` or
  `store.revokeProject(id)`: everything of it leaves the open store. That is its rows, its writes, unsent ones
  included, and its conflicts.
- **The store core does it** for that request, with the functions of the same names: one transaction deletes all
  of this from the database, and the coordinator then drops it from memory. It cannot be undone.

What the page has to know of each:

- **A workspace.** `store.revokeWorkspace(workspaceId)` deletes the workspace's rows, its writes, unsent ones
  included, and its conflicts from the open store. Every write made in the store is the workspace's, also one to
  a table with `workspace: null`, whose rows stay. The store stays open, so call `dispose()` when there is
  nothing left to show.
- **A project.** `store.revokeProject(projectId)` deletes the project's rows, the writes to its entities and
  its conflicts, and leaves the rest of the workspace.
- **The promise.** Both resolve once the data is gone and the open subscriptions have been read again, so each
  subscriber has the window without its rows by then (`store-core.test.ts`, "sends no row of a revoked project
  after its revocation was answered"; `client.coalesce.test.ts`). One whose query fails keeps the window it had, and
  `onWorkerError` hears of it (see "When a query runs again"). They reject with `RevokeError`: `failure` is
  `'not-deleted'` when the deletion failed, and the data is then still readable, so ask again, or call
  `dispose()`. It is `'closed'` when the store closed first.
- **Other tabs** have stores of their own. Ask in each.
- **Stop the feed first.** A sync batch applied after the revocation writes its rows again.
- **Start it again after a project's revocation**, from a snapshot. The revocation also deletes comments whose task
  the store does not know, and these can be another project's.

"Revoking a workspace or a project" below says which writes and conflicts count as the project's.

## Bring your own entity

Wiring a new entity (your own projections, commands, and overlay definition) onto the
kernel is shown end to end, as a worked and executable example, in
[`examples/reference-consumer`](../../examples/reference-consumer):

```bash
pnpm --filter reference-consumer test
```

Its store core, `createBookmarkCore` in `bookmark-store.ts`, is `createStoreCore` with the app's
schema, table, projections and submit port. The boot is `bootCoordinator`'s: it creates the library's
tables and yours, and starts with an empty log.

The core writes the sync feed into the `bookmarks` table with `createBaseTableSink`
wrapped in `createSyncBackSink`, so a row delivered late does not regress the table and a server
delete or `reset` removes rows from both the table and the coordinator ("reference consumer: the
synced table follows the feed").

### Your tables and the library's

A `ClientSchema` holds your tables and `entities`: each table you write to through intents, with the
column that holds the id of its rows. Every load creates the tables anew, so a changed schema needs no
version and no migration.

```ts
// schema.ts
import type { ClientSchema } from '@statebloom/store';

export const schema = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);`,
} satisfies ClientSchema;

export type AppTable = keyof typeof schema.entities;
```

The library creates its own tables in the same database: `statebloom_intents`, the log of the writes made in
this tab, and, while a large snapshot is applied, `statebloom_staged_rows`. Do not declare them. A schema
that does is refused with `ClientSchemaError` (`failure` `'client-schema'`), whose message says what
to remove. So is one whose `entities` name a table or a column that the `sql` does not define, the parent's
column included (`intent/table.test.ts`, `intent/coordinator.parent.test.ts`), and one whose `sql` uses the
name of a table or an index twice (`schema-loader.test.ts`).

- **Every write names its table.** `emit` takes `entityTable`, and it is stored with the write. The
  SQL overlay, the sync-back sinks and the coordinator use it to tell the writes of several tables
  apart. A table that `entities` does not name is refused before anything is stored.
- **Every write says whether it creates, updates or deletes its row**, in `op`: `'create'` with
  `expectedRevision` 0, since there is no row yet, or `'update'` or `'delete'` with the revision of the row it
  was made on. A write whose two fields contradict each other is refused before anything is stored. The log,
  the SQL overlay and `createHttpIntentSubmitPort` all read `op`: a create shows as a row of its own and is
  sent as a POST, an update as a PATCH, and a delete hides its row and is sent as a DELETE. The
  `auditLabel` is a name for people and decides nothing (`intent/op.test.ts`).
- **A delete hides its row at once** and takes an empty `change`:

  ```ts
  await store.emit({
    auditLabel: 'note.delete',
    change: {},
    entityId: note.id,
    entityTable: 'notes',
    expectedRevision: note.revision,
    id: crypto.randomUUID(),
    op: 'delete',
    createdAt: Date.now(),
  });
  ```

  See "Deleting a row" for what happens when the server does not accept it.

- **A table can name its parent.** When the rows of a table belong to rows of another one, give its
  entry in `entities` the column that holds the parent's id:

  ```ts
  entities: {
    tasks: 'id',
    comments: { id: 'id', parent: { column: 'task_id', table: 'tasks' } },
  },
  ```

  A write whose `change` holds `task_id` then waits while the create of that task has no answer, so a
  comment made offline is not refused because its task had to be sent twice. When the server refuses
  the create, the comment is refused with it, in the same atomic write, and has its own entry on
  `listRejects`, also when the feed has a row with the id of the task: another client may have made it. The
  same goes for the rows under that comment, if their table names it as parent. An unsent edit or delete of
  the task is refused too when there is no row with its id. When there is one, it is listed on `listConflicts`
  with that row, and is not sent until the user chooses.
  A write that reaches the store after the refusal, from a page that has not heard of it or a form left open,
  is treated in the same way: an edit or a delete of the task at revision 1, or a comment on it. When the row of
  another client was under the create at a later revision, so is an edit or a delete up to that revision.
  For a comment this ends once the notice of the create is dismissed and a row with the id has arrived. For an
  edit or a delete of the task it ends once that row has moved past the revision, or the user keeps a change over
  it: until then the store cannot tell an edit of that row from a form saved on the refused one, and lists it as
  a conflict. Both end when the task is created again. An edit that keeps the user's change over the listed row
  names the conflict, and is sent: see
  [Conflict policy](#conflict-policy-the-server-decides-the-client-never-merges).
  A create that `emit` could not store is treated as a refused one: the writes that wait for it are refused,
  and so are those that arrive later.
  When two creates name each other as parent, each would wait for the other, so `emit` rejects the second.
  Writes to other rows are still sent. Without `parent`, writes to different tables do not wait for
  each other. The parent table must be in `entities` too, and may be the same table
  (`intent/coordinator.parent.test.ts`).

- **TypeScript checks the name** where the store is given the names: `createSyncedStore<AppTable>(…)` on
  the page, which needs only the type, and `bootCoordinator`, which reads them from the `schema`. A page
  store without the type argument accepts no write.
- **Your id column decides the id scheme.** `statebloom_intents` holds ids as text. An entity id is read as the
  type of the id column of its table and stored as that column prints it, so `uuid`, `integer` and
  `text` (a ULID, a nanoid) all work, and an id the type does not accept rejects the `emit`. Use a UUID
  (`crypto.randomUUID()`) as the id of a row that a page creates, so that two clients never choose the same one.
  So `08` names
  row 8 of a table with an `integer` id, and the server gets `8` (`intent/table.test.ts`). A
  workspace id is text of any form. Two spellings of one UUID are the same workspace.
  A coordinator built with `createWritePathCoordinator` rather than `bootCoordinator` reads no column types:
  spell an integer id there as the column prints it.

`statebloom_intents` (`created_at` is the field `createdAt` of the write) can be read in a query of your own, but its columns may grow with a release. A write that is queued
again after a failed attempt keeps the status `pending` there: it was sent. So does one whose turn had come
when a 429 arrived, although it was not sent yet.

Declare no foreign keys between your tables. The feed delivers each table by itself, a snapshot empties one
before it fills it again, and a revocation deletes table by table, all of which a foreign key can refuse.
`createStoreCore` fails the boot for one.

## Sync and conflict policy

This section states what the package does and does not do when a write meets a server. Each claim
names the code or test that proves it; paths are relative to `src/`. The same statement is on the
docs site as [Sync and conflict policy](https://docs.statebloom.dev/sync-policy/).

### Conflict policy: the server decides, the client never merges

- A write is an intent that carries the `expectedRevision` of the row it was computed against
  (`intent/machine.ts`, `NewIntent`). The server compares it with the row's current revision.
- A stale revision comes back as a `conflict` result with the server's current row. The intent is
  rejected, the optimistic overlay stops applying so the projection returns to the server value, and
  the conflict is recorded. The change is never applied silently. Proof: `intent/machine.test.ts`
  ("I4: a stale expectedRevision surfaces a conflict and never silently applies"),
  `intent/coordinator.test.ts` ("surfaces a conflict from the API and rolls the projection back to
  base").
- `describeConflict` (`intent/conflict.ts`) lists the fields whose attempted value differs from the
  server's, the whole change and the revision gap. What happens next is the application's choice: the coordinator keeps
  the conflict until `clearConflict(intentId)` clears it, and an overwrite is a new intent emitted
  at the server's revision (`intent/coordinator.test.ts`, "exposes surfaced conflicts and resolves
  them"). It names the conflict it answers in `conflictIntentId`.
- An edit or a delete of a row whose create was refused or dropped is never sent by itself to a row that
  another client made with the same id. It is listed as a conflict with that row, whether it waited for the create
  or reached the store later. Without `conflictIntentId` the store cannot tell the user's choice from a second
  save of the same form, and lists the write again. An id that is not that of a listed conflict of the row, at the
  revision the write expects, changes nothing (`intent/coordinator.parent.test.ts`, suite "a write that
  arrives after its create was refused").
- An answer takes effect once it is stored. Until then the write counts as pending and keeps
  showing. The answer and what it does to other writes (the revision it rebases them onto, or the
  refusal of the edits that waited for a refused create) are one atomic write. When that write
  fails, `flush` rejects, nothing is announced, and the next flush sends the write again by its
  `intent_id` (`intent/bindings.test.ts`, suite "an answer that is not stored"). Dismissing a
  conflict or a refusal, and discarding an unanswered write, delete the row first in the same way:
  if the delete fails the call rejects, the write stays listed, and the call can be made again
  (`intent/bindings.test.ts`, suite "a dismissal the store does not take").
- A refusal that is not a conflict (a 4xx other than 401, 408 and 429) reverts the
  overlay and is recorded as a reject until `acknowledgeReject` (`intent/coordinator.test.ts`,
  "surfaces a plain reject"). It says that the server applied nothing, so the user can make the write
  again, which gives it a new `intent_id`.
- An answer that leaves open whether the write was applied is never listed as a refusal. A 408, a 429 and
  every 5xx are retryable, a 500 included, since a server can fail after it has committed. So is a 2xx in
  which the adapter reads no revision, which is also logged. The write is sent again under the same
  `intent_id`, and a server that remembers the id applies it once
  (`intent/bindings.undecided.test.ts`). A retryable answer keeps the overlay and
  requeues the write. That write waits out the server's delay, counted from the end of the flush,
  then the coordinator flushes it again; a flush that runs sooner does not send it, and goes on with
  other entities' writes (`intent/bindings.test.ts`, "408/429 and every 5xx -> retry";
  `intent/coordinator.test.ts`, "requeues on a retry verdict (load shed), preserving the optimistic
  overlay, and auto-replays after the scheduled delay" and "waits out a retry verdict before sending
  it again, even when another flush runs first"). A delay (`retryAfterMs`) that is below 1 ms, above
  2,147,483,647 ms or not a number is replaced by the default one of 2 s, so a bad `Retry-After` neither
  floods the server nor stops the queue (`intent/coordinator.retry.test.ts`, suite "a delay no timer can
  wait out").
- A 429 limits every write, so it also ends the flush. Nothing is sent until its delay is over, and a
  `flush` the application calls sooner sends nothing either, and neither does another flush under way; then
  the coordinator goes on with the queue in order. A submit port of your own asks for this with `rateLimited: true` on its `retry`
  result (`intent/coordinator.retry.test.ts`, suite "a rate limit").
- An attempt fails when `submit` throws or the server answers with a retryable status. It counts when the
  server accepted or refused another write in the same flush. An attempt answered with a retryable status
  other than 429, a 500 for example, also counts when the server decided any write since the attempt before:
  the server works, and still has no answer for this write. When it decided none, the device is offline or
  the server is down, and every write is sent again until that ends, however long it takes. An outage that
  starts after the server decided a write counts as one attempt at the most. A write is therefore retried
  without end, and not listed as unanswered, while the user makes no other write
  (`intent/coordinator.retry.test.ts`, suite "the attempts that count towards the cap").
- A write with `DEFAULT_RETRY_ATTEMPT_CAP` (3) failed attempts that count is listed by `listRejects` with
  `reason` `'unanswered'`, beside the plain rejects (`reason` `'refused'`). It stays queued and its
  overlay stays, the later writes to its entity wait behind it (it was sent, so even a write over
  every field it wrote does not replace it), and no flush sends it until the user chooses: `retryUnanswered` sends it again with its attempts reset, `discardUnanswered` drops
  it and reverts its overlay. A dropped create takes down the edits made on it at revision 1 and the writes that
  name its row as parent: the server may never have made the row, and one with its id may be another client's. The
  edits are listed as conflicts when a row with the id is there, and everything else as refused. An edit made on a later revision stays. One made at revision 1 once the create is dropped is held
  in the same way while the row with the id is at revision 1 (`intent/coordinator.parent.test.ts`, suite "an
  unanswered create the user drops"). `acknowledgeReject` does not drop it. In a worker, the store handle's
  `retryUnanswered` and `discardUnanswered` send requests of those kinds, which the store core
  passes to its coordinator, and the handle's `subscribeSyncState` lists the write (see "Showing it
  to the user") (`intent/coordinator.test.ts`, suite "a write that keeps failing").
- Between two queued local writes to one entity, a later write replaces an earlier one only when it
  writes every key the earlier one wrote and the earlier one was never sent. Otherwise both stay
  queued, in order, each with its own `expectedRevision` (`intent/machine.ts`, `supersededBy`;
  `intent/coordinator.test.ts`, "an offline edit survives the next edit of a different field;
  same-field edits still supersede; durable rows match memory"). The replacement is stored and the
  replaced writes are given up in one statement: a failed save leaves the earlier writes
  stored and queued, and a rejected `emit` never costs a write saved before it
  (`intent/bindings.test.ts`, suite "replacing an unsent write"). When a write made meanwhile replaces them as
  well, they are given up with that one's own save. A create also replaces an unsent create of its
  row, whatever that one writes. An edit made on a create that could not be stored is refused: a later create
  does not take it up (`intent/coordinator.test.ts`, "refuses an edit made on a create that was not stored, also when it
  is made again").
- The coordinator deletes the writes that will never be sent or shown again, from the log and from
  `statebloom_intents`, by itself: a replaced write (`superseded`) and a cancelled one (`abandoned`) at the
  end of every `flush` and `applySyncBatch`. A write replaced by an emit that is still being stored
  stays until that emit succeeds. A queued or in-flight write, one that was sent and not answered, and a
  listed conflict or reject are never collected. `collectGarbage()` runs the same collection; an application does not
  need to call it (`intent/coordinator.test.ts`, suite "automatic garbage collection").
- A write that was sent and is queued again (the transport failed, its response was lost, or the
  server answered with a retryable status) is never replaced, because the server may already have
  applied it. It is sent again with its `intent_id`, and the later write is sent after it
  (`intent/machine.test.ts`, "a queued intent that was sent before"; `examples/reference-consumer`,
  "the next edit of the field queues behind it: the server sees it replayed, then the edit at the
  revision it produced").
- A write queued behind another write to the same entity is rebased onto the revision the earlier
  write produced only when both expected the same revision and the earlier write's ack proves the
  one it produced: an ack with
  `rebaseSiblings: true`, which `createHttpIntentSubmitPort` returns only when the adapter's
  `readAck` says so. The rebased revision is written to `statebloom_intents` with the ack. A foreign write in
  between still conflicts
  (`intent/coordinator.test.ts`, "rebases the coexisting queued intent onto its predecessor ack" and
  "still conflicts when a foreign write lands between the ack and the queued intent flush"). So does
  one that landed before the earlier write: a draft opened at revision 1 is not carried past a
  foreign revision 2 by an own write from 2 to 3 (`intent/bindings.test.ts`, suite "a stale edit
  beside an own acked write").
- Without that proof (an adapter with `readRevision` only, or `readAck` returning
  `rebaseSiblings: false`), the queued write keeps its own `expectedRevision`. Once the earlier
  write has advanced the row, the server answers it with a conflict that carries the row, the
  earlier write included. The write is rejected and never retried, and the application resolves it like
  any conflict (`intent/bindings.test.ts`, "without a proven ack, is sent at its own revision and
  surfaces a resolvable conflict, once"). Supply `readAck` when the server can report the revision
  a write produced, also when it answers a replayed `intent_id`.
- A synced row never replaces a newer one. The coordinator's base ignores an upsert whose revision
  is lower than the one it holds and replaces the row at an equal or higher revision
  (`intent/machine.ts`, `syncBaseBatch`); an intent stops overlaying once the base reaches its
  revision (`intent/machine.test.ts`, "I1/I5"). The table the SQL overlay reads is written by the
  `SyncSink` the application passes to `createSyncBackSink`, so the same rule holds there only if
  that sink applies it. `createBaseTableSink` (`sync/base-table-sink.ts`) does: it writes an upsert
  only when its revision is not lower than the stored row's, applies `delete` and `reset`, writes
  a batch in transactions of at most 2,000 rows, and refuses a batch with an upsert whose revision is not a number
  of 1 or more (`sync/base-table-sink.test.ts`). Its table needs a primary key or unique constraint
  on the id column.
- A hard `delete` of a row in the sync feed, through `createSyncBackSink`, also removes the
  entity's `confirmed` intents from the log and from `statebloom_intents`, so an acknowledged create whose
  row was deleted or left the synced scope before it was delivered stops showing
  (`intent/bindings.test.ts`, "collects a confirmed create whose row never synced, in memory and
  in the store"). While the entity has writes the server has not answered (`queued`, `pending`), these and
  its `confirmed` intents stay, so a created row the user has edited shows until the edit is decided, and a
  revocation can tell which project the edit is of. The `delete` is remembered in memory until a row for the
  entity arrives or none of those writes is left. The `confirmed` intents are then collected, at the end of
  the flush that got the last answer or with the write the user discards. A create made after the `delete` is
  not one of them: it shows until its own row arrives. A row for the entity after the `delete`, in the same
  batch or a later one, is a new row. The `confirmed` intents made on the deleted one are then collected
  at once, so they neither hide the new row nor rebase an edit of it (`intent/delete.test.ts`, suite "a row
  that is deleted and made again"; `intent/bindings.unanswered-edit.test.ts`; `intent/bindings.test.ts`,
  suite "a delete that arrives while the create is unanswered").
- A `reset` starts a snapshot of the table that may span several batches, and the feed ends it
  with a `snapshot-end` change after the snapshot's last row (`RowChange` in
  `sync/sync-source.ts`). `createSyncBackSink` records the entities the snapshot delivers. At
  `snapshot-end` it collects, from the log and from `statebloom_intents`, the `confirmed` intents of every
  entity whose create was confirmed before the `reset` arrived and that the snapshot did not
  deliver, with the same delay as a `delete` while the entity has unanswered writes. A create confirmed
  while the snapshot arrives is kept, since its row may come after the
  snapshot; a batch before the marker collects nothing. A second `reset` before the marker restarts
  the record, and a marker with no `reset` since the sink was created collects nothing. A feed that never
  sends `snapshot-end` gets no collection at a `reset` (`intent/bindings.test.ts`, suite
  "createSyncBackSink and the end of a snapshot"). When one coordinator serves several overlaid tables, a
  snapshot collects only the creates of its own table.
- Several overlaid tables can share one intent log. A table shows only the writes emitted with it as
  their `entityTable`, also when two tables have an entity with the same id
  (`projection/entity-overlay.shared-log.test.ts`). The coordinator knows an entity by its table and
  its id too: a write to task 7 neither replaces, holds back nor hides one to note 7, and
  `project(table, id)` and the `base` rows of `bootCoordinator` name the table
  (`intent/coordinator.tables.test.ts`). A `reset` drops the seeded rows of its own table that the
  new snapshot omits (`intent/bindings.sync-base.test.ts`).
- Over `createBaseTableSink`, `createSyncBackSink` writes each chunk of a batch and deletes the intents
  it collects in one transaction, and the coordinator adopts the chunk once that is stored. A snapshot is
  there whole or not at all (see "What a sync holds up"). When a transaction fails, `applyChanges`
  rejects, the table, `statebloom_intents` and the coordinator are as the chunk before left them, and the same batch
  delivered again does the rest (`intent/coordinator.atomic.test.ts`; `intent/bindings.sync-base.test.ts`).
- A base sink of your own takes part in this with an `applyChangesWith` method
  (`TransactionalSyncSink`): it runs the function it is given in the transaction that writes the
  batch, which is then one chunk. To have several, implement `ChunkedSyncSink`. One without it takes
  two steps, each stored by itself: your sink writes, then the intents the batch collects are deleted. If
  one of them fails,
  `applyChanges` rejects and the coordinator has not adopted the batch; the table may already hold it.
  Deliver the batch again, which has to be safe with your sink.
- `createSyncBackSink` and `createSyncBackSinks` read the key and version of each synced row from
  `idColumn` and `revisionColumn` (defaults `'id'` and `'revision'`). Pass the same names as the
  table's `EntityOverlayDefinition`, one pair per `SyncBackSinkEntry`; an upsert without a string
  or integer id, or without a numeric revision, in those columns is skipped with one `console.warn` per
  batch. An integer id is the entity id its text gives: `7` is the row of a write to `'7'`.

There is no CRDT, no operational transform and no automatic field-level merge. Concurrent edits to
different fields of one row still conflict, because the revision is per row.

### Deleting a row

A write with `op` `'delete'` goes through the same states as any other (`intent/delete.test.ts`).

- The row is hidden from the moment the write is made: from every query over `optimisticEntity`, and from the
  coordinator's `project`. It stays hidden while the server has not answered, also while the write is sent
  again after a lost or undecided answer, always under the same `intent_id`.
- Once the server has accepted the delete, the row stays hidden until the feed removes it, with a `delete`
  or a snapshot without it, or sends a newer version of it. A server that keeps the row and sets the
  deleted column sends that version, and your query filters it out as before.
- When the server refuses the delete, or answers with a conflict, the row shows again as the store holds it.
  The entry on `listRejects` or `listConflicts` has `op: 'delete'` and an empty `change`, so your `reapply`
  and `keepMine` have to read `op`:
  `store.emit({ …, change, op, conflictIntentId: intentId, expectedRevision: serverRevision })` deletes the row
  again. `conflictNotice` has no fields to compare for a delete, so say in `describe` what
  the user deleted.
- Edits of the row that were made before the delete and not sent yet are sent first. A refused delete
  therefore costs none of them. A delete of a row whose create has no answer waits for that answer, and is
  refused with the create, or a conflict when another row has the id.
- While a delete hides a row, `emit` rejects any other write to it. Give a new row an id of its own.
  The deletes of a parent and of its children are writes of their own: deleting a task hides no comment.
- Revoking the workspace or the project removes the delete with the row, and an answer that arrives later
  changes nothing.

With `createLocalStore`, pass the same write to `emit`. `applyServerResult` with an `ack` takes the row out of the
store.

### The server is bring-your-own

The package ships no server, no wire format and no transport. `expectSyncServer` of `@statebloom/testing`
runs your server through the rules of this section: see [Check your server](#check-your-server).
[`examples/reference-server`](../../examples/reference-server) is a small server that keeps them, over SQLite
and HTTP, and its README names the code for each. The application supplies:

- `IntentSubmitPort.submit(intent, signal)` (`intent/coordinator.ts`), which sends one write and returns
  `ack`, `reject`, `conflict` or `retry`. An `ack` states with `rebaseSiblings` whether its
  `serverRevision` is proven to be the revision this write produced. `createHttpIntentSubmitPort`
  and `toServerResult` (`intent/bindings.ts`) map HTTP statuses onto those results for a REST-style
  server; the table is pinned by `intent/bindings.test.ts` (`toServerResult`).
- A `SyncSource` (`sync/sync-source.ts`), which streams `upsert`, `delete`, `reset` and
  `snapshot-end` row changes into the store. Any feed that satisfies the interface works. After a
  `reset`, the adapter sends the snapshot's rows, then one `snapshot-end`, then the changes made
  since the snapshot was taken. It sends the `reset` once the server has fixed what the snapshot
  holds. Without `snapshot-end`, a `reset` collects no intent.
- A server that keeps a per-row revision starting at 1, rejects a write whose expected revision is
  stale, and reports the revision a write produced. Revision 0 means "no row yet" and marks a create,
  so a base row or synced row at revision 0 is refused (`createLog`, `syncBase`, `createLocalStore`),
  and an update with `expectedRevision` 0 throws. A server that numbers from 0 must
  add one before its rows reach the client.
- Revisions of an id that keep rising when its row is deleted and created again: the new row is at a
  higher revision than the deleted one ever had. Keep the last revision of a deleted row, or number
  all rows from one sequence. When the feed connects again it sends a snapshot, without the `delete`. A row that
  restarted at 1 then looks like an older version of the row the user edited: the user's confirmed write goes on
  hiding it, and their next edit can overwrite another user's without a conflict.
- For deletes, a server that takes a `DELETE` at the adapter's `updatePath`, with `expected_revision` and
  `intent_id` in the body as for a PATCH. `createHttpIntentSubmitPort` hands both to your `send`, which can
  move them to headers when something between drops the body of a DELETE. Answer 204 without a body, or
  another 2xx with a revision the adapter reads. After any other 2xx the delete is sent again, since a proxy
  may have answered. Accept a delete of a row that is already gone: a 404 is a refusal, and the user is told that the
  delete was not saved.
- Each `intent_id` applied at most once. A write whose answer was lost, or did not say whether the write was
  applied, is sent again with the same `intent_id`. What the server answers to the repeat depends on what became of the first one:
  - **Accepted:** accepted again, and nothing is applied. The answer has the revision the write produced
    then, also when the row has moved on. A server that did not keep it answers with the row's
    current revision, and the adapter's `readAck` says `rebaseSiblings: false`. Never a conflict: the user
    would be asked about their own write.
  - **Conflicting:** a conflict again, with the row as it is now. Nothing was applied, so the server need
    not remember the write and can judge it anew: its expected revision is still stale.
  - **Refused:** nothing was applied, so the server can judge it anew here too. It refuses the write again, or
    accepts it when the reason is gone.

  A refusal or a conflict therefore has to mean that nothing was committed. Record the `intent_id` in the
  transaction that applies the write, so that a server that fails between the two cannot apply it twice.

  A repeat has no age limit while the page is open. A page can stay open for days without a connection, so remember an applied
  `intent_id` at least that long, or as long as the row it wrote. Once the server has forgotten it, the
  write is judged as new: a create is refused as a duplicate key and listed as a reject, and an edit
  conflicts with the revision it produced itself. A delete leaves no row to remember it by, which is one more
  reason to accept the delete of a row that is gone.

#### Check your server

`expectSyncServer` takes the two adapters your application gives the store, the submit port and the sync
source, and runs one case for each rule. It needs neither a browser nor PGlite. Point it at a server that
runs, on data of its own, since it leaves the rows it creates:

```ts
// server.test.ts
import { expectSyncServer } from '@statebloom/testing';
import { it } from 'vitest';
import { source, submit, workspaceId } from './adapters.js'; // yours, signed in as a test user

it('keeps the rules of a sync server', () =>
  expectSyncServer({
    create: (n) => ({ title: `Note ${n}`, workspace_id: workspaceId }),
    source,
    submit,
    table: 'notes',
    update: (n) => ({ title: `Edit ${n}` }),
  }));
```

It prints each case with its rule and what the server did, and throws the same report when a rule is broken.

| Case                      | Rule                                                                                                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `revision-from-1`         | The revision of a row starts at 1.                                                                                                                                          |
| `revision-reported`       | The answer to a write has the revision it produced.                                                                                                                         |
| `stale-write`             | A write whose expected revision is stale is a conflict that holds the current row, also when two arrive at once.                                                            |
| `repeat-accepted`         | An accepted `intent_id` is accepted again and applied once, also when both are under way at once.                                                                           |
| `repeat-conflicting`      | A conflicting `intent_id` is a conflict again, with the row as it is now.                                                                                                   |
| `refusal-commits-nothing` | A refused write changed nothing. The case creates a row that exists.                                                                                                        |
| `delete-accepted`         | A delete is accepted, with a 204 or a revision, and accepted again.                                                                                                         |
| `delete-stale`            | A delete whose expected revision is stale is a conflict, and the row stays.                                                                                                 |
| `delete-of-a-gone-row`    | The delete of a row that is already gone is accepted. A 404 is a refusal.                                                                                                   |
| `feed-changes`            | The feed delivers each change, at the revision the answer had.                                                                                                              |
| `feed-deletes`            | The feed delivers a deleted row as a `delete`, or as a newer version of the row.                                                                                            |
| `snapshot-complete`       | The rows of a snapshot follow its `reset`, and one `snapshot-end` follows them.                                                                                             |
| `snapshot-first`          | The changes made since the snapshot was taken follow its `snapshot-end`, and none is lost. The case writes while the feed opens, so a server that loses few may pass a run. |

Four rules stay with you, since no answer of a server shows whether it keeps them. The report lists them:
how long an `intent_id` is remembered, that it is recorded in the transaction of its write, that a server
which may have committed never answers with a refusal, and that conflicts and the feed hold only rows the
user may read. Nor does a case create a deleted id again, so test yourself that its revisions keep rising.
For an application without deletes, `deletes: false` moves their cases to that list.

### While the connection is down

- Reads and writes go to the store in the worker, so they need no network. `emit` resolves once the
  store has the write (`intent/coordinator.test.ts`, "runs command → intent → ack → sync-back → GC,
  persisting each transition"). That does not mean the server has it, or that it survives a reload. When
  the write was not stored, `emit` rejects with `EmitError` (`failure` `'not-stored'`, fixed text). When
  the store closes or the worker stops answering first, `failure` is `'closed'` or `'unresponsive'`
  (`client.emit.test.ts`). A change that cannot be copied to the worker as it is, is `'not-stored'` too, and
  `cause` says why: the browser's error for one that holds a function, and a `TypeError` for one that holds a
  class instance, which would arrive as a plain object. Emit a plain object under the same
  id (`client.post-failure.test.ts`).
- A flush nobody awaits, the coordinator's own after a failed attempt, reports its failure (a store that
  cannot write an intent's status) to `onFlushError`; the writes stay queued
  (`intent/coordinator.test.ts`, suite "flush failures reach the application").
- If `submit` throws, or resolves without one of the four results, the intent returns to `queued`, the error
  goes to `onSubmitError`, and the flush goes on with other entities' writes; later writes to the same
  entity wait behind it. An error
  that `onSubmitError` itself throws is logged with `console.error` and stops nothing. The
  next `flush` replays the write (`intent/coordinator.test.ts`, "requeues a pending intent when the
  transport fails, then replays it on the next flush" and "sends the other entity in the same flush
  and holds the later write to its own entity"). The coordinator runs that flush itself, 2 s later,
  when the server accepted or refused another write in the same flush. When every submit throws, the
  device looks offline: the application calls `flush` on reconnect
  (`intent/coordinator.retry.test.ts`, suite "a write that is listed as retrying"). A write whose request
  still hangs at that call is sent once more when the request fails
  (`intent/coordinator.retry.test.ts`, suite "a submit that never settles"). A throw counts toward
  the retry cap only in a flush in which the server decided another write (see "Conflict policy"), so a
  write is not listed as unanswered for having been made offline ("does not count a throw while every submit of
  the flush throws: an offline write is never surfaced").
- A submit that gets no answer within `submitTimeoutMs` (`DEFAULT_SUBMIT_TIMEOUT_MS`, 30 s) counts as
  one that threw, with a `TimeoutError`, so a request that hangs after a network change does not hold
  the queue. The coordinator aborts the `signal` it gave the port. `createHttpIntentSubmitPort` passes
  it to your `send` as `request.signal`: give it to `fetch`, so the request is cancelled. An answer
  that arrives later is ignored, and the replay of the write brings it again
  (`intent/coordinator.retry.test.ts`, suite "a submit that never settles").
- A write's `change` must read back from JSON as it was, because `statebloom_intents` stores it that way.
  `emit` drops keys holding `undefined` (the base value then shows) and stores `-0` as `0`, at any
  depth. It rejects, changing nothing, a change holding `NaN` or an infinity, `undefined` or a hole
  in an array, a function, symbol or bigint, an enumerable symbol key, a `toJSON` method, a cycle, or
  any object that is not a plain object or array: a `Date`, `Map`, `Set` or class instance, for example.
  Write a date as its ISO string (`intent/coordinator.test.ts`, "emit and a change JSON cannot store").
- The coordinator stores one step at a time, in call order, and reports a step once it is stored. An
  `emit` is the exception: the coordinator's `project` and `syncState` follow it at once, and go back
  if it is not stored. A write says `pending` once its row does, and is sent after that.
- The package does not detect connectivity. The application calls `flush` on reconnect, and after the
  first `setAuth` (`intent/coordinator.ts`, retry notes on `IntentRetrying`).

### Revoking a workspace or a project

`createStoreCore` runs both revocations with the columns of its table map. A core of your own calls
`revokeWorkspace` and `revokeProject` from `@statebloom/store/internal`:

```ts
await revokeWorkspace({
  coordinator,
  engine,
  schema: SCHEMA,
  scopedTables: { notes: 'workspace_id', settings: null },
  workspaceId: req.scope.workspaceId,
});
if (req.requestId !== undefined) emit({ kind: 'answered', requestId: req.requestId });
```

**A workspace.** One transaction deletes the workspace's intents, unsent writes and conflicts included,
and its rows in the tables listed with a column. The coordinator drops the workspace from memory once
that has committed (`revoke-workspace.test.ts`).

- `scopedTables` lists every table of the schema: the column with the workspace id, or `null` for a
  table that is not scoped to the workspace, whose rows stay. Declare the column `NOT NULL`, as `createStoreCore`
  requires: a row that names no workspace stays.
- It rejects with `RevokeWorkspaceError`, whose `failure` says why, and deletes nothing.
  `'unlisted-table'` means that the list leaves out a table the schema defines, and `'other-workspace'`
  that the id is not that of the store's workspace.
- A UUID matches in upper case, without hyphens or in braces too.

**A project.** `revokeProject({ coordinator, engine, projectId, scopedTables })` deletes, in one
transaction, the project's rows and the intents for its entities, unsent writes included. The coordinator
drops the same writes from memory, so none of them is sent, overlays or is listed as a conflict or a
reject (`revoke-delete.test.ts`, "revokeProject and the intent log").

- **Its entities** are those of its rows (the project itself, a `kind: 'self'` entry such as `projects`,
  and the likes of its `tasks` and their `comments`), and its creates that have not synced yet, found by
  the project column or pivot key in their `change`. Only the columns that the map gives for the create's own
  table count. Once an entity has a synced row, the row decides: a
  task that moved to another project keeps its writes, even with its create still in the log.
- **Ids are compared within their table.** A write names its table (`entityTable`), and the map says what
  its columns refer to. So with integer ids, revoking project 7 leaves alone task 7 of another project,
  and a comment with the id of one of its tasks (`revoke-delete.test.ts`, "with ids that are unique only per
  table"). In a server's row, a column that only other tables of the map
  declare is read as theirs. In a column the map does not declare at all, a UUID or another string counts when it is
  an id of the project, and a number never does. A UUID matches in every spelling; any other id matches exactly.
- **A synced row whose pivot has no row here**, such as a comment that arrived before its task, goes when
  a create of the pivot that the server accepted puts it in the project (`revoke-delete.test.ts`, "revokeProject
  and rows on a task with no synced row"). A create that was refused or has no answer yet is no such proof, since
  another client may have made the server's row of that id: a synced row that names it is one of unknown project.
- **A row of unknown project.** A comment whose task has neither a row nor an accepted create here
  may be the project's, so it goes, whichever project it is of. So does every write to it, sent or not, refused ones
  included, and every write to a comment that has neither a row nor a create itself. The user's own create of a
  comment follows the project that their create of its task names, answered or not. The same goes for each
  `kind: 'via-pivot'` table. A conflict whose row names another project keeps the entity. A comment that names
  no task stays. The feed brings back the rows of other projects: see "Start the feed again" below. It
  cannot bring back a write the server never accepted, so an unsent or refused write to such a comment of
  another project is lost.
- **What it cannot see.** An edit of a `kind: 'direct'` entity, a task for example, with no row and no
  create left in the log, names no project and stays. So does a row of a `kind: 'pivot-endpoints'` table whose
  two ends are not known to be in the project, with the writes to it. When only a create without an accepted
  answer puts an end in the project, the row goes and its table needs a snapshot. A create emitted while the
  revocation runs stays too: the next flush sends it and the server refuses it.
- **`idColumn`.** Each entry names the column of its rows' entities, or `null` for a table whose rows are
  not entities the intent log writes to (a link table with no single id column).
- **Conflicts.** A conflict holds the server's row, and that row can be in the project when the local one
  is gone or still names another project. The conflict is deleted when its row names the project or one of
  its entities, and when it cannot be attributed to any project, such as a comment whose task is not in
  the store. It stays when its entity is known to be in another project, or in none: its row, or without one the
  server's, has NULL for the project or the task, or names a task that is in no project. A conflict of a table with
  `project: null` goes only when its row names the project. An entity whose own row is in another
  project keeps its other writes, and only the conflicted one goes. An entity with no row that a conflict
  puts in the project loses all its writes (`revoke-delete.test.ts`, "revokeProject and the conflicts of the
  project").
- **An answer that arrives later.** A write that was on the wire can still be answered with a row of the
  project. It is then stored as a plain refusal without that row: `listRejects()` lists it and
  `listConflicts()` does not. A late answer whose row names only something that is not in the store is
  stored whole. So the server has to check access before it answers with a conflict, and must not put a
  row in it that the user may no longer read.
- **The user's own words stay.** A `change` that moves an entity of another project into the revoked one
  stays, since it holds the project's id and the user's words only.

**Stop the feed first.** Once a revocation is done, nothing remembers what was revoked. A sync batch applied
after it, one already queued behind it included, writes the rows again. Stop the feed, wait for the
batches it has sent, and then ask for the revocation. `runStoreCore` runs a revocation after a batch that is
being applied. When a core runs one between two chunks of a batch, the rest of the batch is not stored:
the staged rows are deleted, and `applyChanges` rejects, for every table given to `createSyncBackSinks`.

**Start the feed again.** After the revocation of a project, start the feed of what the user may still read, from
a snapshot of each table: a `reset`, every row, and a `snapshot-end`. It brings back a comment of another
project that went because its task had not arrived. When a revocation deleted such rows, the store refuses
changes to their table until a batch with a `reset`: `applyChanges` rejects, and a feed that connects again
after a rejection, as the one of `examples/reference-consumer` does, then sends the snapshot. A feed that
delivers the same changes again instead is refused each time (`revoke-project.test.ts`, "refuses changes to a
table that may lack rows of another project, until a snapshot").

### Showing it to the user

This section is about `@statebloom/ui`, which ships three primitives for the states above. They take
plain data and callbacks and do not import `@statebloom/store`; the write-path coordinator,
the handle of the synced store and `createLocalStore` fit their `store` option as they are. The
`@statebloom/ui` README, "`rejectNotice`, `conflictNotice` and `syncStatus`", has the details.

They render from one read, the coordinator's `syncState()`: `pending`, the number of writes the
server has not confirmed (queued or sent, unanswered ones included), `conflicts` (`listConflicts()`),
`rejects` (`listRejects()`) and `retrying` (`listRetrying()`). The coordinator's `subscribeSyncState(listener)` calls the
listener with the new state after each change, once per turn of the event loop, and not again for
an equal state. Each state holds the whole `retrying` list. So while more than 16 writes are on it, a
flush that gets them accepted reports after every 16th part of those left, and when it ends
(`intent/coordinator.retry.test.ts`, suite "the work of a retry round").

With the synced store the page holds the store handle and never the coordinator. The handle's
`subscribeSyncState(listener)` delivers the same state: once the store core answers, then after
each change, including the changes of a flush nobody asked for (the coordinator's own delayed
retry). A listener added while another is subscribed receives the latest state at once, and the
listeners of one handle share one subscription. `syncState()` reads it once, after the writes
posted before it. Delivery stops when the listener is unsubscribed and when the store closes, and a
waiting `syncState()` then rejects (`client.sync-state.test.ts`).

`createStoreCore` answers these reads. A core of your own does it with `createSyncStateFeed` from
`@statebloom/store/internal`:

```ts
// Once `bootCoordinator` has returned `coordinator`:
const feed = createSyncStateFeed(coordinator, emit);
// In `handle(req)`:
if (req.kind === 'subscribeSyncState' || req.kind === 'unsubscribeSyncState') feed.handle(req);
// On `dispose`, before the engine closes:
feed.close();
```

- `rejectNotice` lists every write on `listRejects` (or a local store's `log.rejects`), in the
  application's words from `describe`; the `auditLabel` is not shown. Each has Retry and Discard
  buttons. For a refused write, Retry writes `reject.change` again through the application's
  `reapply`, then calls `acknowledgeReject`, so the change is never dropped before it is written
  again; Discard calls `acknowledgeReject`. For an unanswered write they call `retryUnanswered` and
  `discardUnanswered`. New rejects are announced politely, and focus moves to the next notice when
  one is resolved (`packages/ui/src/reject-notice.a11y.test.ts`, `reject-notice.browser.test.ts`).
- `conflictNotice` lists every write in conflict with a row of the server: `state.conflicts`, or a local
  store's `log.conflicts`, each through `describeConflict`. It shows the fields that differ with both
  values. "Keep mine" calls the application's `keepMine`, which emits `conflict.change` again at
  `conflict.serverRevision` with `conflict.intentId` as its `conflictIntentId`, and clears the conflict once
  that is stored. "Use theirs" clears it, and the
  server's row comes with the feed; a local store takes the row with `adoptConflict`
  (`packages/ui/src/conflict-notice.element.test.ts`, and the browser test of
  `examples/reference-consumer`).
- `syncStatus` is one line: empty when every write is saved, otherwise the number of writes being
  saved, offline with the writes waiting, a retry in progress, or the writes not sent after the
  retry cap. `syncStatusState` counts them from an intent log, `listRetrying` and `listRejects`, or
  from a sync state (`syncStatusState({ online, ...state })`). A change into or out of offline,
  retrying or not sent is announced politely (`packages/ui/src/sync-status.a11y.test.ts`). The
  application supplies `online`, since the package does not detect connectivity.
- `examples/react-kernel-demo` uses `rejectNotice` and `syncStatus` over `createLocalStore`: a forced reject is listed as
  "Marking 'Write the docs' as done was not saved.", and Retry makes the write pending again.

### When the user leaves with unsaved writes

The store ends with its page, so a write the server has not answered is lost when the tab closes or
reloads. While there is one, `createSyncedStore` has the browser ask the user first, through its standard
`beforeunload` dialog. No code of the application's is needed. `warnBeforeUnload: false` in the options
turns it off.

- The dialog appears from the moment `emit` is called until the server has answered every write. Then the
  listener is removed, since it can keep a page out of the browser's back/forward cache
  (`unload-guard.browser.test.ts`, which closes and reloads a page in Chromium, Firefox and WebKit).
- The text is the browser's. A page cannot change it or leave without the user's choice.
- It is no guarantee. A browser asks only once the user has interacted with the page. It does not ask when
  it crashes or discards a tab in the background, and a mobile browser often closes a page without asking.
- It covers writes given to `emit`. Text the user is still typing is the application's to guard. So is a
  write the server refused or answered with a conflict: the server has answered it, and `rejectNotice` or
  `conflictNotice` shows it.
- A navigation inside the page, by a router, unloads nothing and asks nothing. The store goes on sending.
- It costs one subscription to the sync state from the first write on, the one `subscribeSyncState`
  listeners share: a message from the worker when the number of unanswered writes, the conflicts, the rejects
  or the retried writes change. Changes made together share one message.

### Open limitations

- No automatic merge of concurrent edits; every stale write is surfaced to the application.
- Conflicts are per row; there is no per-field conflict.
- A soft delete made as an update that sets the deleted column hides the row only once the server's row says
  so. Use `op: 'delete'`, which hides it at once, whatever the server does with the row.
- A reload starts empty. A page that is loaded while the server cannot be reached has nothing to read
  until it syncs, and a write the server had not answered is gone.
- Every load downloads the engine, from the browser's cache after the first, and syncs from the server.
- Each tab has its own database and its own sync.
- The package does not detect connectivity.
- Writes are not guaranteed to be idempotent by the package; that depends on the server's handling of
  `intent_id`.
- The package has no server. `examples/reference-server` is one to read, for a single process.
- A confirmed create whose row a snapshot omits is collected only when the feed sends
  `snapshot-end` and the snapshot started after the sink was created. Without the marker, it keeps
  showing until a `delete` for it arrives, its workspace is revoked or the store closes. A create the
  server confirmed just before the `reset` arrived but wrote after the snapshot was taken is collected at
  the marker, or once the server has answered the writes made to the row since, and shows again when its row
  arrives. A row that was created and deleted while its create had no
  answer here, and that no `delete` was sent for since a snapshot came in between, shows from that answer
  until the next snapshot: the store cannot tell it from a row that is still to come.

## Maturity

Below 1.0, at version `0.1.0`: a breaking change ships in a minor version, without a deprecation window
([ADR-0040](../../adrs/0040-statebloom-changelog-and-pre-1-0-breaking-changes.md)).

- **Tests.** `pnpm --filter @statebloom/store test` runs the suites of the package: the write path, sync,
  revocation and the store core over a real PGlite database, the history of `createLocalStore` under random
  sequences of writes, six invariants of the store core under random sequences of writes, answers, sync
  batches, revocations and failing statements (`store-invariants.property.test.ts`), and a store in a worker of a real page in Chromium, Firefox and WebKit. The tests of
  [`examples/reference-consumer`](../../examples/reference-consumer) run an application on it in the same three
  browsers.
- **Review.** Coding agents read the package in eight rounds on 2026-12-29, the last at `a3319d24`, for defects
  that lose or expose data. They traced the code, and each such defect they found has a test, as has each of
  the smaller ones, which were fixed after those rounds (#1047). No person has reviewed it.
- **Use.** No application outside this project has adopted it, and the API has not been through a public
  breaking-change cycle. What the page and its worker say to each other and the columns of the `statebloom_intents` table
  are no interface: any release may change them. An application whose worker is written as in "A store
  worker" reads neither.
- **How long data lasts.** The store is online-first ([ADR-0042](../../adrs/0042-online-first-store.md)). It
  is in memory, and nothing survives a reload: the store starts empty and syncs again from your server.
- **A write the server has not answered** is kept and sent again while the page is open, and is lost when the
  page closes or reloads. The browser asks the user first, and it does not do so in every case: see
  [When the user leaves with unsaved writes](#when-the-user-leaves-with-unsaved-writes).

## What this package does _not_ do

No concrete projection, mutation adapter, or schema is baked in. `SYNC_TABLES`, the client DDL, and
every concrete projection (task-window, comments, risk-signals, …) are supplied by the consumer —
an application's own bindings live in the application. This package imports no app
code; `packages/store/src/index.guard.test.ts` enforces that mechanically.
