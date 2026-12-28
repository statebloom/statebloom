# @statebloom/local-first

`@statebloom/local-first` is the local-first data layer: a local store with optimistic writes that sync to a server.

It holds the local store handle, the projection registry, the optimism-as-join intent machine, the
write-path coordinator, the schema loader and sync. It contains no app-specific code, so any app
can build an optimistic, local-first write path on it.
[`examples/reference-consumer`](../../examples/reference-consumer) is one such app ("Marks", a
bookmark manager), built on this package alone.

The store is not encrypted, and script on your origin can read it. The
[threat model](https://docs.statebloom.dev/security/#local-data) says what is protected, what is not,
and what your server has to do.

## The worker store is experimental

`createStore`, `createOptimisticStore`, the write-path coordinator, sync, eviction and everything in
`@statebloom/local-first/internal` are experimental. `createLocalStore` is not: it keeps its log in
memory, with no disk format and no protocol.

Any release may change:

- the store on disk, the `intents` table included;
- the messages between tabs;
- `StoreCore`;
- `IntentPersistence`.

**A new version may discard the local store**, or be unable to open it. The synced rows come back
from your server. Which unsent writes survive:

- A new version of your own schema keeps all of them: it drops your tables and keeps the `intents`
  log (see "Schema changes discard the local database").
- A release of this package that only adds a column to `intents` keeps them too.
- A release that discards the store, or cannot open it, keeps none. A PGlite with another major version
  of Postgres is one such case. Do not count on a write until your server has it.

This notice goes after one release that does not change the store on disk.

## Two entry points

| Entry point                        | For                                                                                                                                                                                               | Stability                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `@statebloom/local-first`          | Ordinary feature/write-path code: projection contracts, the intent machine, the write-path coordinator, `EntityMutationAdapter`, `optimisticEntity`, the schema loader, the store handle, sync.   | Curated public API. Its worker store is experimental; `createLocalStore` is not. |
| `@statebloom/local-first/internal` | A composition root wiring its own store worker: the default store core, the PGlite engine handle, the Kysely query builder, the windowed-delta differ, workspace eviction, the multi-tab runtime. | Experimental: the seam below the worker store.                                   |

`src/index.guard.test.ts` pins what the `@statebloom/local-first` entry exports: it fails when an
export names an app entity, or when one of the deliberately excluded adapters or sources returns.
The other two generic-core packages, `@statebloom/view` (signals + owned renderer) and `@statebloom/boundaries`
(boundary contract types), sit alongside this one; together the three form the whole kernel.

Compatibility and deprecation expectations for this entry-point table are defined in
[ADR-0040, the StateBloom changelog and breaking-change policy](../../adrs/0040-statebloom-changelog-and-pre-1-0-breaking-changes.md).

## External dependencies

The kernel's external runtime dependencies match `package.json`:

- **PGlite** (`@electric-sql/pglite`) — the local SQL engine (`engine.ts`, behind `@statebloom/local-first/internal`).
  An **optional peer dependency** (`^0.6.0`): only `@statebloom/local-first/internal`'s `openEngine` loads it, so
  install it yourself (`npm i @electric-sql/pglite`) if you import `/internal`; the root entry (`createLocalStore`,
  the intent machine) never does and `npm i @statebloom/local-first` does not install it.
- **Kysely** (`kysely`) — typed query building (`client-db.ts`, behind `@statebloom/local-first/internal`).
- **Zod** (`zod`) — parses stored intents (`intent/store.ts`) and the messages between tabs
  (`channelMessageSchema` in `multitab/protocol.ts`, built on the schemas in `protocol.ts`). A
  malformed message from another tab is dropped. Messages between a page and its own worker are not
  parsed. A page that uses `createStore` or `createLocalStore` bundles no Zod. The schemas are built
  with `zod/mini`, which never tests for `eval` (see "Content-Security-Policy").

Sibling workspace dependencies (`@statebloom/core`, `@statebloom/observe`, `@statebloom/boundaries`) supply common types, observability hooks, and boundary contracts.

## In-memory store: `createLocalStore`

`createLocalStore<V>(options)` keeps an intent log in memory, with no worker, database or sync, and
reconciles it with `project(entityId)`. Its readers subscribe to reactive cells that
`signalFactory` creates, and `signalFactory` is required. This package does not depend on
`@statebloom/view`, so it cannot create a signal itself:

```ts
import { createLocalStore } from '@statebloom/local-first';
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

Other options: `base` seeds authoritative rows, `historyLimit` caps the time-travel history
(`stepCount()`, `logAt()`, `projectionAt()`), and `entityTable` is the table the store's intents
name (default `'local'`). Set it to a table of your schema when the intents move on to the worker
store, which refuses any other.

**A store without a server should call `resolve`** for each write, with an `ack`:
`store.resolve(id, { type: 'ack', serverRevision, rebaseSiblings: true })`, where `serverRevision`
counts up for each entity. The write is then folded into the entity's row and leaves `log`. A write
that nothing answers stays in the log and in memory.

The work of `update`, `resolve` and `project` grows with the unsettled writes of their entity alone.
The number of other entities does not add to it. `log` and the argument of `subscribe` list every entity, so they are built
when they are read, once per write. `historyLimit` unset keeps that true: with a limit, a write may
search the history for the step to drop.

## Tracing across the worker boundary

`createStore({ …, trace: {} })` traces the boundaries the page crosses with `traced()` from
`@statebloom/observe`: boot (with the worker's `createBootTimer` phases as child spans), intent emit,
sync send and ack, store query, projection frame delivery (queue time is the wait for the frame), and
the other requests it posts. Each span's context rides on the request as its optional `trace` field
(`encodeTraceContext`); the page's spans land in `trace.buffer` (a fresh buffer by default), and
`inspect()` merges them into the snapshot's `traces`. Omit `trace`, or pass `enabled: false`, and each
call site costs one null check; with `enabled` omitted, the dev/production gate of `traced()` applies.

A worker joins the trace with `createStoreCore`'s `trace` option, whose spans the snapshot of
`inspect()` holds beside the page's. That snapshot shows entity ids, audit labels, intent ids and
subscription ids as tags such as `‹entity 1›`, which stay the same until the store is opened again,
since an id can be personal data. Projection names and statuses stay readable. `createStoreCore`'s
`showRawIds: true` shows the ids: set it in development only. A core of your own is wrapped at its factory:
`withTracing((emit, begin) => createCore(emit, begin), { sink })` (from
`@statebloom/local-first/internal`) opens a `worker/<kind>` span for each request as a child of the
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
otherwise), so code beside the store records into the same buffer. `traceNetwork(store.trace)` is
how a sync adapter records the inbound network: `request('snapshot')` per fetch, the stream's
connected time from `connected`, `alive` (a heartbeat), `dropped` and `stopped`, and each connect or
reconnect, its wait to connect as `queuedMs`, from `connecting` and `refused`. Every span is
`sync/<op>`, and a failure is an error of kind `sync` with a fixed message (`stream dropped`,
`connect refused` or `request failed`). The `reason` the adapter passes is the error's `cause`,
which the trace event leaves out, so a server's answer that quotes user data stays out of the trace.

A missing or malformed `trace` yields no parent and never throws (`traceParent`); a peer that predates
the field ignores it. The `intents` row is unchanged: it has no trace column, so a row rehydrated by a
later boot starts its own trace.

## Boot timing

A store core times its boot with `createBootTimer` (from `@statebloom/local-first/internal`): it
marks `engine-ready` when the engine is open, `schema-loaded` when the boot schema is applied and
`first-query` when the first query has returned, then sends `finish()`'s `BootTiming` (each phase's
time since the timer started, and `totalMs`) as the `ready` event's `timing`, with `warm` saying
whether the engine was already open. `createStoreCore` marks the first two. The package sets no boot budget: your schema, engine and
the devices you target decide what a boot should cost, so measure them and check the timing in
your core.

```ts
import { createBootTimer } from '@statebloom/local-first/internal';

const BUDGET_MS = { cold: 2000, warm: 300 }; // measured for this application, not a default

const timer = createBootTimer();
// … open the engine, then timer.mark('engine-ready'); apply the schema, then
// timer.mark('schema-loaded'); run the first query, then timer.mark('first-query').
const timing = timer.finish();
emit({ kind: 'ready', timing, warm });
if (timing.totalMs > (warm ? BUDGET_MS.warm : BUDGET_MS.cold)) {
  console.warn('[store] boot over budget', timing.phases, timing.totalMs);
}
```

## A store worker

A store that survives a reload runs in a worker. `createStoreCore`, from
`@statebloom/local-first/internal`, is everything such a worker needs but the parts that are yours: the
schema, the tables, the projections and the way a write reaches your server. This is a complete one, for
an application with notes. Its schema:

```ts
// schema.ts
import type { ClientSchema } from '@statebloom/local-first';

export const schema = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);`,
  version: 1,
} satisfies ClientSchema;
```

And its worker:

```ts
// store.worker.ts
import {
  createHttpIntentSubmitPort,
  optimisticEntity,
  type EntityMutationAdapter,
  type EntityOverlayDescriptor,
  type ProjectionDefinition,
} from '@statebloom/local-first';
import {
  createMultiTabRuntime,
  createQueryBuilder,
  createStoreCore,
  type TabRequest,
} from '@statebloom/local-first/internal';
import { schema } from './schema.js';

interface NoteRow {
  id: string;
  optimistic: boolean;
  title: string;
}

const overlay: EntityOverlayDescriptor<never> = {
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
  createAuditLabel: 'note.create',
  createPath: (workspaceId) => `/workspaces/${workspaceId}/notes`,
  updatePath: (workspaceId, id) => `/workspaces/${workspaceId}/notes/${id}`,
  readRevision: (body) => (body as { revision?: number }).revision,
  readConflict(body) {
    const { current } = body as { current?: { revision: number } };
    return current && { currentRevision: current.revision, currentValue: current };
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
        return { body: await response.json(), status: response.status };
      },
      workspaceId: session.workspaceId,
    }),
  tables: {
    notes: { columns: ['title'], overlay, project: null, workspace: 'workspace_id' },
  },
});

const runtime = createMultiTabRuntime({
  createCore,
  emitToTab: (event) => self.postMessage(event),
  locks: navigator.locks,
  openChannel: (name) => new BroadcastChannel(name),
});

self.onmessage = (e: MessageEvent<TabRequest>) => runtime.handleTabRequest(e.data);
```

`createMultiTabRuntime` lets the tabs of the application share the core, and works with one tab too. The
page is in "Several tabs on one data directory".
[`examples/reference-consumer`](../../examples/reference-consumer) is this wiring for another
application, with a browser test of two tabs.

### The table map

`tables` has an entry for every table of the schema. What the sync feed writes, what the coordinator
takes over from it and what a revocation deletes are derived from the one entry, so they cannot
disagree.

| Field            | What it says                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `columns`        | The columns the feed delivers. The id, the revision and every column the other fields name are added.                                                                                             |
| `workspace`      | The column with the workspace id, or `null` for a table that is not scoped to the workspace.                                                                                                      |
| `project`        | How a row belongs to a project, or `null`: `'self'` for the table of projects, `{ column }`, `{ column, through }` by way of another table, or `{ columns, through }` for a table of links to it. |
| `overlay`        | The descriptor the table's projections pass to `optimisticEntity`.                                                                                                                                |
| `idColumn`       | The key column, where neither the schema's `entities` nor the overlay names it and it is not `id`.                                                                                                |
| `revisionColumn` | The version column, where the overlay does not name it and it is not `revision`.                                                                                                                  |

A comment that belongs to the project of its task is
`project: { column: 'task_id', through: 'tasks' }`, where `tasks` has `{ column: 'project_id' }`.
`workspace` and `project` have no default: a table left out of a revocation would keep rows the user may
no longer read. A map that leaves out a table, or contradicts the schema or an overlay, fails the boot
with `ClientSchemaError`.

### When a query runs again

The core runs the query of an open subscription again after a write, an answer of the server, a delayed
retry, a synced batch or an eviction, whether or not a page asked for it. A projection that lists its
`tables` is run only when one of them changed. List the base table of each overlay it reads, and `intents`
only if the query reads that table itself. A projection without `tables` is run after every change. A name the
schema does not define fails the boot.

The page first gets the whole window, then what changed in it. Changes made while a query runs are
read by one more run, and a synced batch by one run after its last row. The queries run apart from the
requests, so a write waits for one query at most.
The `engine.query` a projection is given only reads. It writes nothing to browser storage, which would
cost a look through every file of the store for each query, and a statement that would write rejects.
When a query fails, the page keeps the window it has, `onWorkerError` gets an error with
`context.failure` `'projection'`, and the next change runs the query again. So does a `setWindow`, also
for the window asked for last.

`setWindow(start, end)` on a source reaches the projection's `query` as its third argument. A projection of `kind`
`'coordinator'` gets the store's `WritePathCoordinator`, for a list such as the conflicts, which are in no
table of yours.

### Show a write in the same frame

`emit` posts the write to the worker, and the new rows come back when the worker has stored it and read the
projection again. A worker that is busy makes the page wait. `createOptimisticStore` is `createStore` for a
page that does not want to: it applies a write to the rows on the page before the next paint, and hands
them back to the worker as soon as the worker's rows contain the write. A page that uses `createStore`
loads none of this.

Say how a write changes a row, in a module that imports types only, so that it brings neither the engine nor
Zod into the page:

```ts
// note-rows.ts
import type { OptimisticProjection } from '@statebloom/local-first';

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
import { createOptimisticStore } from '@statebloom/local-first';
import { noteRows } from './note-rows.js';
import type { schema } from './schema.js';
import { startStoreWorker } from './start-store-worker.js'; // see "Several tabs on one data directory"

const store = await createOptimisticStore<keyof typeof schema.entities>({
  optimistic: [noteRows],
  userId,
  worker: startStoreWorker(),
  workspaceId,
});
```

Spread the same object into the worker's `ProjectionDefinition`, `{ ...noteRows, tables, query, rowEq }`.
The boot then fails with `ClientSchemaError` when `table` is missing from the schema's `entities` or from the
projection's `tables`.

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
  writes does not undo the second, and another tab's later write replaces both. When `emit` rejects, for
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
- `evict` with `'teardown'` keeps the synced rows. The next boot of the workspace shows them.
- `setAuth` for another user or workspace than the store's is refused, with or without the multi-tab runtime.
- `trace: {}` traces the requests and the write path (see "Tracing across the worker boundary").
- `openEngine` replaces how the engine is opened, for a store that starts from a dump or for a query of
  your own beside the core.
- `offlineLimitMs` locks a store that was offline too long (see "Refuse a store that was offline too long").
- `onBootReport`, `onSubmitError`, `retryAttemptCap`, `scheduleRetry` and `submitTimeoutMs` are
  passed to `bootCoordinator`.

### Submit ports by table

An application with several APIs gives each table its port with `createDispatchingSubmitPort`:
`createDispatchingSubmitPort(tasks, { comments })` sends the writes to `comments` through one port and
all others through the first.

### What a sync holds up

A click does not wait for a sync. The engine runs one transaction at a time, so the leader and the core
share the work out:

- **Two lanes.** The leader has one lane for the page: writes, dismissals, subscriptions, windows and
  reads. The other is for `applyChanges` and `flush`. Each lane runs one request at a time, in the order
  they arrived. The page's lane goes first, except that a `flush` waits for the writes made before it.
- **Alone.** `setAuth`, `evict`, `evictProject`, `wipe()` and `destroy()` wait for both lanes, and what
  comes after them waits for them. So no write or batch moves across a revocation.
- **Chunks.** The core stores a batch in transactions of at most 2,000 rows (`SYNC_CHUNK_ROWS`). A write
  that arrives meanwhile is stored after the current one. `applyChanges` resolves after the last.
- **A fair share.** While requests of the page keep coming, one chunk runs after every 32 of them, so
  the feed goes on.

A chunk costs two flushes of the engine's files, however few rows it has. For a snapshot of 50,000 rows
(`store-core.lanes.test.ts`):

|                               | Row statements | Transactions | Flushes | A write waits for at most |
| ----------------------------- | -------------- | ------------ | ------- | ------------------------- |
| In one transaction, as before | 50,000         | 1            | 2       | 50,000 rows               |
| In chunks of 2,000            | 50,000         | 26           | 52      | 2,000 rows                |

The snapshot has one transaction more than its rows need. A table never shows half a snapshot: when
the rows after a `reset` are more than one chunk, they go to a table of the library's own,
`statebloom_staged_rows`, and the last transaction puts them in place of the old ones. This happens at
the `snapshot-end`, or at the end of a batch without one. A store that stops before that boots with the
old rows, complete, and drops the staged ones. A batch without a `reset` shows chunk by chunk, and one
that stops halfway keeps the chunks it has stored. In both cases, deliver the batch again
(`intent/coordinator.crash.test.ts`).

What a page can notice: a query made right after an `applyChanges` that was not awaited can run before
the batch. Await `applyChanges` to read its rows. A `subscribe` whose `unsubscribe` arrives before it has
run is dropped.

### A core of your own

`StoreCore` is the interface between the runtime and a core. An application the default core does not
fit writes its own, from the parts this package exports. The documentation of `StoreCore.handle` lists
the rules it has to keep. `expectStoreCore` of `@statebloom/testing` checks them against a real engine:

```ts
// store-core.test.ts
import { expectStoreCore } from '@statebloom/testing';
import { it } from 'vitest';
import { createCore } from './store-core.js'; // yours: (emit) => StoreCore

const workspaceId = '7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b';

it('keeps the rules of a store core', () =>
  expectStoreCore(createCore, {
    boot: { userId: 'user-1', workspaceId },
    // A write and a synced batch that each change the projection's window.
    emit: {
      auditLabel: 'note.create',
      change: { title: 'Written here', workspace_id: workspaceId },
      entityId: '00000000-0000-4000-8000-000000000001',
      entityTable: 'notes',
      expectedRevision: 0,
      id: '00000000-0000-4000-8000-000000000002',
      ts: 1,
    },
    projection: { name: 'notes', params: { limit: 10 } },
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
  }));
```

It throws an error that lists every rule the core breaks. It does not test `flush`, whose answer waits
for a server, nor what a revocation or a wipe leaves on disk.

What the two lanes of `createMultiTabRuntime` may do to your core:

- `handle` may be called for a write, a dismissal, a subscription, a window or a read while a `sync` or
  a `flush` has not resolved. It is never called for two requests of one lane at once. `boot`, `setAuth`,
  `evict`, `evict-project`, `dispose` and `wipe` come alone.
- A write may reach the core before a batch that was posted first. The write carries its own revision, so
  the server decides as it would have.
- Every answer needs the `requestId` of its request. Without one the leader has to guess between the two
  tabs. `expectStoreCore` asks for a write during a `sync` and checks both answers.
- `handle` gets a second argument, a function to await between two transactions of a `sync`. Pass it on:
  `await sink.applyChanges(req.table, req.changes, betweenChunks)`, where `sink` is what
  `createSyncBackSinks` makes over `createBaseTableSink`. A core that ignores it may let a write wait for
  the whole batch.

A core that cannot do two things at once can queue its requests itself, in the order it gets them.

A page made with `createOptimisticStore` goes on applying a write until a `delta` names it in `writes`. Send
one to each open subscription whose query reads the write, after the query has run, and without a `delta`
field when the window is the same. `expectStoreCore` checks that the write it makes is named.

A core without an offline limit answers `confirmAccess` with `answered` and does nothing else. For one with a
limit, `createOfflineLimit` keeps the times (see "Refuse a store that was offline too long"):

```ts
// limited-store.ts
import { bootCoordinator, createOfflineLimit, StoreLockedError } from '@statebloom/local-first';
import type { IntentSubmitPort } from '@statebloom/local-first';
import type { PgliteEngine, StoreEvent, StoreRequest } from '@statebloom/local-first/internal';
import { schema } from './schema.js';

const limitMs = 14 * 24 * 60 * 60_000;

export async function openLimited(
  engine: PgliteEngine,
  { userId, workspaceId }: Extract<StoreRequest, { kind: 'boot' }>,
  submit: IntentSubmitPort<{ title: string }>,
  emit: (event: StoreEvent) => void,
  endSubscriptions: () => void // yours: forget them all, since the pages ask again
) {
  const limit = createOfflineLimit({
    limitMs,
    onChange({ locked, until }) {
      if (locked) endSubscriptions();
      emit({ kind: 'access', locked, until });
    },
  });
  const coordinator = await bootCoordinator({
    engine,
    offlineLimit: limit,
    schema,
    submit,
    userId,
    workspaceId,
  });
  /** Call it first in `handle`: what it throws is the rejection of a refused request. */
  async function admit(req: StoreRequest): Promise<void> {
    limit.admit(req);
    if (req.kind !== 'confirmAccess') return;
    await limit.confirm(req.at);
    if (limit.isLocked()) throw new StoreLockedError(); // the confirmation was too old
    void coordinator.flush(); // the writes that waited
  }
  return { admit, coordinator, limit };
}
```

Ask `limit.isLocked()` before each `delta`, `syncState` and `inspection` you send, since a query can end after
the limit, and call `limit.close()` before you close the engine or wipe the store. Give `expectStoreCore` the
sample `passOfflineLimit`, a function that moves the clock past the limit, to have this checked.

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
| `dispose`, `wipe`          | `closed`, which ends every other request too and may name none   |
| the others                 | `answered`                                                       |
| any that the core rejected | `error`                                                          |

A store with an offline limit also sends `access`, which answers no request: before `ready`, when the store
locks and after each `confirmAccess`. The leader passes it to every tab.

A `setWindow` that a later one replaced before it ran gets no answer, and neither does a `subscribe`
that its `unsubscribe` overtook. A `boot` is always first. A
`wipe` names the user who signs out, and a store of another user is left alone. A `delta` lists in `writes`
the ids of the writes its window now takes into account, and has no `delta` field when the window stayed
the same. A tab of another version of the application may leave out the ids and the user. The leader then
answers the tab whose request the core was given last.

## Several tabs on one data directory

Two tabs must not open one `dataDir` with an engine each. `createMultiTabRuntime`, from
`@statebloom/local-first/internal`, lets them share one: create it in your store worker and pass it
every request. `createStore` does not start it, so a worker that hands requests straight to its
store core serves one tab only.

The runtime needs a [secure context](https://developer.mozilla.org/docs/Web/Security/Secure_Contexts):
HTTPS, or `http://localhost` and `127.0.0.1`. It uses `navigator.locks`, `crypto.randomUUID`,
and `crypto.subtle` for a store in browser storage. Browsers leave them out of a plain-HTTP page on
any other host, such as a development server opened by its LAN address, so creating it there throws.
`createLocalStore`'s `update` uses `crypto.randomUUID` too, unless the call passes `meta.id`.

```ts
// store.worker.ts
import { createMultiTabRuntime, type TabRequest } from '@statebloom/local-first/internal';
import { createCore } from './store-core.js'; // `createStoreCore({ … })`: see "A store worker"

const runtime = createMultiTabRuntime({
  createCore,
  emitToTab: (event) => self.postMessage(event),
  locks: navigator.locks,
  openChannel: (name) => new BroadcastChannel(name),
});

self.onmessage = (e: MessageEvent<TabRequest>) => runtime.handleTabRequest(e.data);
```

Every tab starts its own dedicated worker from that file:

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
import { createStore } from '@statebloom/local-first';
import { startStoreWorker } from './start-store-worker.js';

const store = await createStore({
  userId,
  worker: startStoreWorker(),
  workspaceId,
});

// One tab reads the server's feed, for all of them.
store.onRole((isLeader) => {
  if (isLeader) startSync(store);
});
```

`?worker&url` makes Vite bundle the module as a worker and gives its address, in the dev server and in
a build. Do not write `new Worker(new URL('./store.worker.ts', import.meta.url))`: under
Trusted Types it throws in Chromium, Firefox and WebKit, and Vite finds the worker only in that exact
form, so the address cannot go through a policy there. Name the policy in the page's `trusted-types`
directive (see "Content-Security-Policy").

The library names the data directory: see "Where a store is kept".

The runtime calls `createCore` in the tab that leads, and gives the core the requests of every tab
through `handle`, in two lanes (see "What a sync holds up"). The runtime answers `ping` itself. `onRole` reports `true`
once the tab leads; a tab that leads does so until it closes. Without the runtime no role is
reported and `onRole` stays at `false`, so do not wait for it there.

`createStore` rejects at once when the worker's script fails to load or throws, with the browser's event
as the error's `cause`. A `createStore` that rejects, for that, for an `error` of the store or after
`bootTimeoutMs`, terminates its worker. To try again, call it with a new worker: that one can lead, in
the same page too (`client.boot-failure.test.ts`).

Call `destroy()` when a tab is done with the store. On the leader it closes the store core, resolves
on its `closed`, and a waiting tab then leads (`multitab/runtime.leader-change.test.ts`, suite
"destroy() on the leader tab"). A tab that closes without it, or crashes, frees its locks, so a
waiting tab leads all the same.

The worker that holds the Web Lock for the `dataDir` leads and runs the store core; the others relay
their requests to it, and receive its events, over a `BroadcastChannel` named
`statebloom:<dataDir>` (`multitab/`). Spellings of one browser directory, such as `idb://notes` and
`idb://./notes`, share the lock and the channel, which the path without empty, `.` and `..` segments
names (`multitab/runtime.data-dir.test.ts`). For a store in memory the name also has the workspace id,
as `statebloom:<workspaceId>:memory://`. So a tab that opens another workspace on `memory://` leads a
store core of its own, and tabs of one workspace share theirs (`multitab/runtime.workspace.test.ts`).
On a `dataDir` of your own in browser storage, a tab of another workspace is refused with
`StoreWorkspaceError` (see "Users and sign-out").
The channel has no authentication. Every script on the
same origin that knows the data directory name can read the deltas and acks sent to the other tabs and
post requests, evictions included, as if it were one of them.

The runtime parses each message it receives against the protocol schemas (`channelMessageSchema`
in `multitab/protocol.ts`) and drops one that does not match with a `[multitab]` console warning,
so a malformed message never reaches the leader or a follower. That protects against malformed
messages. It does not protect against a hostile script on the same origin, which can post
well-formed ones. Treat
every script the origin serves as able to read and change the local store.

### Where a store is kept

`createStore({ userId, worker, workspaceId })` without a `dataDir` opens a store that survives a
reload. The library gives it an `idb://` directory with a random name, and the next boot of the same
user and workspace opens it again (`store-registry.browser.test.ts`, in Chromium, Firefox and
WebKit). `idb://` is the default because it works in all three. This needs a worker that uses
`createMultiTabRuntime`. In any other worker the `boot` request arrives without a `dataDir`, and
`openEngine` rejects it.

Pass a `dataDir` for `memory://`, which keeps nothing, or for a special case, such as another
backend. Do not build it from a user id. It becomes the name of a database or a directory, of a lock
and of a channel, and every script on the origin can list the first three.

The runtime lists the stores in browser storage in an IndexedDB database of its own,
`statebloom-registry`. Each entry has the data directory, a random store id, the workspace id, a key
for the user and whether the store is being wiped. `memory://` stores and file system paths have no
entry.

- **A known user id can be checked.** The registry holds no user id. The user key is a SHA-256 of the
  user id and a random salt of the origin. The salt is stored beside it. So whoever can read the
  browser's storage and already knows a user id can check whether that user has a store here.
- **A tab that was asleep during a wipe.** A tab reads the store id when it boots, and again when it
  gets the lead, before it creates a store core. If the id has changed or is gone, the store was wiped
  meanwhile. The tab then opens nothing, sends nothing it held, and reports `'store-wiped'`
  (`multitab/runtime.registry.test.ts`). A tab whose `takeOver` boot is not answered yet goes on with
  a new store. A `memory://` store has no id to compare. A tab that slept through its wipe for more
  than 5 s can still send the writes it held when it wakes up.
- **A wipe that was cut short.** A wipe marks the entry before it deletes anything and removes it
  last. A boot that finds the mark finishes the removal before it opens a store. If a tab still has the
  store open, it is closed first, as for `wipeUser`. If the removal fails again, `createStore` rejects.
- **When the browser refuses the registry.** Where IndexedDB is blocked, or fails, `createStore`
  rejects with `StoreRegistryError` (`failure` `'store-registry'`) and opens nothing, also for a
  `dataDir` of your own in browser storage. The library does not go on without the registry, because
  a signed-out user's store could then be opened again. The application chooses what follows: tell the
  user, or boot with `memory://`, where a tab of another workspace has a store of its own. A wipe whose
  mark cannot be written deletes nothing, and `wipe()` rejects.

A worker that drives its core without `createMultiTabRuntime` does not use the registry: its stores
have no entry and none of these checks.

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
this way. `csp.browser.test.ts` boots `memory://` and `idb://` stores in Chromium, Firefox and WebKit
and checks that neither policy is broken.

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
With `createMultiTabRuntime`, let the boot throw it: the leader reports it to its own tab and to the
waiting followers, and each `createStore` rejects with `WasmBlockedError`. The same goes for
`WasmDownloadError` (`failure` `'wasm-download'`), when `pglite.wasm` cannot be loaded: the server does
not have it, sends it as another type than `application/wasm` or breaks off, or the device is offline.
The browser's own error is its `cause` in the worker only. After it, boot in a new worker. A worker that drives its
core itself reports a rejected boot to its tab. An error that is not one of this package's gets a
fixed text, because its message may quote user data. Such a worker needs a `dataDir` in
`createStore`:

```ts
// store.worker.ts, for a store that only one tab opens
import {
  ClientSchemaError,
  SchemaDowngradeError,
  StoreOwnerError,
  StoreWorkspaceError,
  WasmBlockedError,
  WasmDownloadError,
  type StoreEvent,
  type StoreRequest,
} from '@statebloom/local-first/internal';
import { createCore } from './store-core.js'; // `createStoreCore({ … })`: see "A store worker"

const emit = (event: StoreEvent) => self.postMessage(event);
const core = createCore(emit);

function reportBootFailure(error: unknown) {
  const known =
    error instanceof WasmBlockedError ||
    error instanceof WasmDownloadError ||
    error instanceof StoreOwnerError ||
    error instanceof StoreWorkspaceError ||
    error instanceof SchemaDowngradeError ||
    error instanceof ClientSchemaError;
  emit(
    known
      ? { kind: 'error', message: error.message, context: { failure: error.failure } }
      : { kind: 'error', message: 'the store failed to boot' }
  );
}

let queue = Promise.resolve();
self.onmessage = ({ data: req }: MessageEvent<StoreRequest>) => {
  queue = queue
    .then(() => core.handle(req))
    .catch((error: unknown) => {
      console.error('the store core rejected a %s request:', req.kind, error);
      if (req.kind === 'boot') reportBootFailure(error);
      // Report the other kinds as the documentation of `StoreCore.handle` says.
    });
};
```

An application's own `zod` schemas in the worker are not covered. Building an object schema with
`zod` tests once whether `eval` is allowed. Under this policy the browser reports a violation, and
Zod goes on without `eval`. `zod/mini` does not make that test.

## Users and sign-out

When a user signs out, remove every store of theirs. An application that boots a store for each
workspace leaves one behind for each of them:

```ts
import { wipeUser } from '@statebloom/local-first';

async function signOut() {
  try {
    await wipeUser(userId); // every workspace, in every tab
  } finally {
    await store.destroy(); // this page's own handle, if it has a store open
  }
}
```

`wipeUser(userId)` deletes the synced rows, the unsent writes and everything else in those stores, and
their data directories. Send the unsent writes first if the user wants to keep them. It runs in the page
and needs no worker and no open store: removing a directory takes no engine. So it also removes a store
whose every boot fails, such as one that another major version of Postgres wrote
(`user-stores.browser.test.ts`, in Chromium, Firefox and WebKit).

- **Open tabs.** Every tab of the user receives an `onWorkerError` with `context.failure`
  `'store-wiped'` and its store closes, in this page too. The tab that leads a store removes it. Tabs
  and stores of other users stay as they are.
- **When it cannot finish.** It marks all stores of the user in one step before it deletes the first.
  From then on no boot opens one of them. When some cannot be removed, for example because a tab hangs
  for more than 30 s, it rejects with `WipeUserError`: `failure` is `'stores-left'` and `left` says how
  many. Ask the user to close the other tabs, and call it again. The next boot of a marked store also
  removes it first, and so does a tab that hung, once it wakes up. The same holds when the page is closed
  half way (`multitab/runtime.registry.test.ts`, suite "wipeUser"). It rejects with `StoreRegistryError`,
  and has deleted nothing, when the browser refuses the registry.
- **Signing in again.** Start no boot for the user while it runs. Once it has resolved, any user can sign
  in at once.
- **A `dataDir` of your own.** The library knows whose store it holds once a boot of it has gone through.
  Before that it may be another user's, so `wipeUser` leaves it alone and does not count it.
  `listStores()` shows it with `hasOwner: false`. If it is the user's, close its tabs and call
  `removeDataDir(dataDir)`. The registry keeps its entry until a later boot and wipe of that directory.
- **What it does not know.** A `memory://` store is gone when its tab closes. A store of a worker without
  `createMultiTabRuntime` has no entry in the registry: call `wipe()` on its handle. The runtime needs
  its `locks` and `openChannel` options as shown below, since `wipeUser` uses the same locks and channels.

`listStores()` resolves with the stores of the origin, of every user: `dataDir`, `workspaceId`, `state`
(`'open'`, or `'wiping'` when a removal has begun) and `hasOwner`. It names no user. A `dataDir` of your
own is listed as you wrote it, less any empty, `.` and `..` segments.

`wipe()` on a store handle removes that one store. Use it to clear one workspace.

A store belongs to one user. `createStore` and `bootCoordinator` take a required `userId`, and the
first boot of a store writes it to `statebloom_meta` as the store's owner, with the `workspaceId`
beside it. A `dataDir` therefore holds one user's copy of one workspace. A directory the library names
is found by both, so another user or workspace never gets it (see "Where a store is kept"). What follows
about another user's or workspace's store is for a `dataDir` of your own.

- **Another user.** A boot whose `userId` is not the store's owner fails before any intent is
  loaded or sent, and deletes nothing: `bootCoordinator` throws `StoreOwnerError`, and the worker
  reports it as an `error` event whose `context.failure` is `'store-owner'`, on which `createStore`
  rejects with `StoreOwnerError`. The message is fixed and names no user. The first user's unsent
  writes and synced rows stay in the store until that user boots it again
  (`schema-loader.test.ts`, "refuses another user before loading or flushing an intent, and
  deletes nothing"; `client.owner.test.ts`). An application that ignores the error shows no data
  for the store and sends nothing from it. The application chooses what follows: open a different
  `dataDir`, or take the store over. Taking over is an explicit call: `createStore` with
  `takeOver: true` and a new worker (the refused one serves nothing more), or `bootCoordinator`
  with `takeOver: true` and `schema`. The boot then deletes the other user's tables (those of
  earlier schema versions too), unsent writes,
  intent quarantine and owner stamp in the same transaction that adopts the store, so nothing of
  theirs is loaded or sent, and an interrupted takeover leaves their store as it was
  (`schema-loader.test.ts`, "takeOver drops the other user's store in the boot transaction: nothing
  of theirs is loaded or sent" and "an interrupted takeOver leaves the other user's store, its
  owner and its writes as they were"; `examples/reference-consumer`, "B, refused, takes the store
  over: it boots empty and A's unsent write is never sent"). With tabs of the previous user
  attached, their leader wipes the store as for `wipe()`, those tabs receive `'store-wiped'` and
  close, and the taking-over tab then leads and boots the empty store
  (`multitab/runtime.owner.test.ts`, "B takes over the store of A with tabs of A attached: they
  close, B boots it empty, nothing of A is sent"). A store core passes the `boot` request's
  `takeOver` to `bootCoordinator`.
- **Another workspace.** A boot of the store's user with a `workspaceId` other than the store's fails
  in the same way, with `StoreWorkspaceError` (`context.failure` `'store-workspace'`): before any intent
  is loaded or sent, with nothing deleted or written. It means that the application gave one `dataDir` to
  two workspaces. Leave the `dataDir` out, or use one for each workspace. The store still boots for its
  own workspace, with its unsent writes (`schema-loader.test.ts`, suite "bootCoordinator and the store's
  workspace"). When the user differs too, the error is `StoreOwnerError`, so nothing is told of another
  user's store. The message is fixed and names no workspace.
  - `takeOver` does not help: it is for the store of another user, and this one holds the user's own
    unsent writes. To give the directory to another workspace, boot the store for its own workspace and
    call `wipe()`. A takeover of another user's store gives it the workspace of that boot.
  - A UUID is the same workspace in upper case, without hyphens or in braces. Any other id is compared
    as it is.
  - Each `memory://` store is a store of its own, so none is refused. A dump that `openEngine` loads
    brings its workspace with it, and is checked.
- **Tables of earlier schema versions.** An upgrade keeps a table the new schema no longer defines,
  since it may hold data only this store has. `statebloom_meta` records the name of every table any
  version defined. A takeover or a wipe drops them all, and revoking the workspace drops the
  ones the current schema no longer defines (see "Offline behaviour"). A table the application created outside
  its `ClientSchema` is not recorded and not dropped: clear it yourself. A store written before that
  record existed, holding a table the current schema does not define, cannot be accounted for: a
  takeover is refused with `StoreOwnerError` and deletes nothing, and `wipeStore` keeps that table
  and both stamps, so no other user or workspace can boot the store. `StoreHandle.wipe()` removes the data
  directory, that table with it. To give such a store to another user, open a different one,
  or close every store on it and call `removeDataDir(dataDir)`, which also deletes unsent writes
  (`schema-loader.test.ts`, suite "with tables an earlier schema version defined").
- **No owner or workspace yet.** A store created before the owner stamp existed, or whose schema the caller
  loaded without `bootCoordinator`'s `schema` option, is adopted by the first boot with a `userId`
  (`schema-loader.test.ts`, "a store with no owner stamp is adopted by the first user that boots
  it" and "without `schema`, checks the stamp the caller-loaded schema holds and adopts when
  absent"). In the same way a store without a workspace, which an earlier version of the library wrote,
  takes the one of its next boot ("a store of a build that recorded the owner alone takes the workspace
  of its next boot"). `claimStoreOwner(engine, userId, workspaceId)` is the same check for a store booted
  without `bootCoordinator`.
- **Schema changes.** A stale-schema discard keeps the owner and the workspace, so bumping the schema
  version does not let another user in, and an interrupted upgrade leaves both as they were
  (`schema-loader.test.ts`, "a stale-schema discard keeps the owner stamp: a bumped version does
  not let another user in").
- **One store.** `wipe()` on the store handle deletes every table of the schema and of its earlier
  versions, the intent log with
  its unsent writes, the intent quarantine and the owner and workspace stamps, closes the store as
  `destroy()` does, then removes the data directory from browser storage (see "What stays on disk"); the
  next boot, by any user and for any workspace, starts empty. A flush waiting on a submit abandons its batch, so no write is
  sent or written after the wipe starts; a write already on the wire may still reach the server
  (`schema-loader.test.ts`, suite "wipeStore"). The store core handles the
  `wipe` request by running `wipeStore` with its coordinator, then closing its engine and
  acknowledging `closed`; it does not remove the directory itself. A failed deletion is an `error`
  with `context.failure` `'wipe'`, on which `wipe()` rejects, and so it does when the directory could
  not be removed.
- **Credentials.** `setAuth` must name the store's user and workspace. Who checks that depends on how
  the worker reaches its core. With `createMultiTabRuntime` (see "Several tabs on one data directory"),
  the leader refuses the `setAuth` of another user with an `error` (`context.failure` `'store-owner'`,
  seen through `onWorkerError`), and that of another workspace of the store's user with
  `'store-workspace'`. It passes neither to the core. A worker that hands requests straight to its core
  gets no such check: every `setAuth` reaches the core, and the submit port is not told whose it is.
  `createStoreCore` checks it itself. A core of your own must compare the `userId` and `workspaceId` of
  `setAuth` with those its `boot` named and, when one differs, keep the credentials it had and report
  the same error:

  ```ts
  if (req.kind === 'setAuth') {
    const isOwner = req.userId === bootUserId;
    if (!isOwner || !isSameWorkspace(req.workspaceId, bootWorkspaceId)) {
      const { failure, message } = isOwner ? new StoreWorkspaceError() : new StoreOwnerError();
      emit({ kind: 'error', message, context: { failure } });
      return;
    }
  }
  ```

  `isSameWorkspace` is yours. The library takes a UUID in upper case, without hyphens or in braces for
  the same workspace, and compares any other id as it is.

  `flush` does not wait for `setAuth`: the core's submit port decides what a submit without
  credentials does.

- **Windows.** A source's `setWindow` is posted at the next animation frame, or the next microtask
  where `requestAnimationFrame` does not exist (or through `schedule` when given), once, with the
  latest window asked for since the last post; a window whose subscription closed before then is
  not posted (`client.source.test.ts`, suite "setWindow is posted once per frame"). The tab that
  runs the store core hands it the page's requests one at a time, in the order they arrive; a
  `setWindow` for a subscription whose previous `setWindow` has not started yet replaces that one in
  its place, so a scroll does not leave a queue of windows nobody will see. A window does not move past a `subscribe` or `unsubscribe` of its subscription
  (`multitab/leader.test.ts`, suite "createLeader window requests").

With several tabs on one `dataDir`, sharing it through `createMultiTabRuntime` (see "Several tabs on
one data directory"):

- A follower tab sends its boot to the leader, which answers once its own boot has gone through:
  `ready` when the tab's user and workspace are the store's, the `'store-owner'` error when the user is
  not, and the `'store-workspace'` error when only the workspace is not. A refused tab
  is not attached and never becomes the leader (`multitab/runtime.owner.test.ts`, "A leads, B joins:
  B is refused and never leads; the next tab of A leads when A closes", and the suite "or of one user in
  two workspaces, on one directory in browser storage").
- The leader serves a tab only once it has accepted that tab's boot. What the tab sent before the
  answer waits, in order. When the tab is accepted it runs, also when the tab has closed meanwhile.
  When the tab is refused it is dropped, so none of a refused tab's requests reach the store core
  (`multitab/runtime.refused-tab.test.ts`). A tab can be refused long after its first boot: every new
  leader judges it again, and another user may have taken the store over by then. Its unsent writes
  are lost with its user's store. Its handle receives the `'store-owner'` error through
  `onWorkerError` and closes: `emit()`, `query()`, `inspect()` and `applyChanges` reject, and
  `wipe()` resolves, since its user's store is gone. The store of the other user is untouched.
- When the leader's own boot fails for another reason, every follower waiting for an answer, and
  every later one, receives the same `error` and its `createStore` rejects ("gives the waiting and the
  later followers the same error, and stays the leader"). The leader stays only while its worker runs,
  and its own `createStore` terminates the worker as it rejects (see "Several tabs on one data
  directory"). The next tab whose worker still runs then leads. When a core throws on boot
  instead of reporting an `error`, the leader sends the `error` to its own tab and the waiting
  followers: a `WasmBlockedError`, a `WasmDownloadError` or a `ClientSchemaError` by its `failure`, and an error that is
  not this package's as `'[store] the store core failed to boot'` ("answers its own tab and the
  waiting followers when the core throws on boot", "names a blocked WebAssembly to its own tab and
  the waiting followers"). A core that throws `StoreOwnerError`, `StoreWorkspaceError` or
  `SchemaDowngradeError` is treated as one that reports it: the leader steps down, as below. When
  `createCore` itself throws, the tab gets the same `error`, its store closes and another tab may lead
  (`multitab/runtime.core-failure.test.ts`). A leader that never answers is bounded by
  `createStore`'s `bootTimeoutMs` (default 60 s), after which the boot rejects
  (`client.owner.test.ts`, "rejects when no ready arrives in time, as for a follower whose leader
  never answers").
- The store core's `handle` may reject, for example when an `emit` cannot be persisted. The leader
  goes on with the next request from every tab, and the tab that sent the rejected one receives an
  `error` (seen through `onWorkerError`) with fixed text, `context.failure` `'request'`,
  `context.request` the request's kind and, for an emit, `context.intentId`; a sync's
  `applyChanges` rejects, as do the tab's `emit()` (with `EmitError`), `evict()` and `evictProject()`
  (with `EvictError`), `query()` and `inspect()` waiting on it. A rejected emit is not accepted: a
  follower tab does not replay it to a later leader, so emitting it again is the application's choice,
  as in a single tab where the
  coordinator rolls the write back (`multitab/leader.test.ts`, "createLeader with a core that
  rejects a request"; `multitab/runtime.handoff.test.ts`, "a follower emit the leader's core
  rejected is reported to its tab and not replayed to the next leader"). `destroy()` still closes
  the engine after a rejection, and a rejected `wipe` is an `error` with `context.failure` `'wipe'`,
  after which the engine is closed and the other tabs close as for a wipe that succeeded.
- When the leader closes or dies, a follower's requests go to the next leader, which may be the tab
  itself. They run there once and in the order the tab made them, a `flush` after the others. A closing
  leader takes none (`multitab/runtime.leader-change.test.ts`). What happens to a request no leader had handled
  depends on its kind:
  - `emit`, `flush`, `evict` with `'revoked'`, `evictProject`, `resolveConflict`,
    `acknowledgeReject`, `retryUnanswered`, `discardUnanswered`, `confirmAccess` and `inspect` are held and sent to
    the next leader, as long as the tab that made them stays open. So is a `wipe`.
  - A revocation (`evict` with `'revoked'`, or `evictProject`) that a leader could not do is held for
    the next leader too, although its promise has rejected. Asking again replaces it
    (`multitab/runtime.leader-change.test.ts`, suite "a revocation a follower tab asks for").
  - Subscriptions, with their latest window, are opened again on the next leader.
  - `applyChanges` rejects, since the old leader may have applied the batch. Read it again from the
    source.
  - `evict` with `'teardown'` is not sent: the leader skips it while another tab is attached, and the
    promise resolves with the data kept.
  - An unanswered write is known to the old leader only. The next leader sends it again, so a
    `retryUnanswered` or `discardUnanswered` that reaches it finds nothing to do; a write that
    fails again is listed again, and the user can discard it then.
- A tab promoted to leader boots the store itself. If the store refuses its user or its workspace, that
  tab gets the error, stops leading and, once its store core has closed, gives up the lock. A `wipe` it
  held is not run. So a tab of the store's user and workspace takes over and answers the waiting tabs
  ("B promoted before any leader judged it: its boot is refused, it steps down and A leads").
- A promoted tab on an older bundle than the one that wrote the store is refused the same way: its
  boot fails with `SchemaDowngradeError` and drops nothing, its `createStore` rejects with it, and
  it stops leading, so a tab on the newer bundle leads and answers the waiting tabs ("an old-bundle
  tab promoted first is refused for the downgrade, steps down, and a newer tab leads"). When every
  tab is on an older bundle, each is refused in turn and none is left waiting ("with every tab on
  an old bundle, each is refused for the downgrade and none is left waiting"). A follower's boot is
  not checked against the schema version: the schema lives in the leader's store core, so a
  follower on an older bundle is served by the leader's.
- A follower's `setAuth` is not forwarded: every tab's writes are sent with the leader tab's
  credentials, which are for the store's user and workspace. The follower's worker keeps the last one its page gave,
  in memory. When the tab leads, its store core gets them and sends the writes that wait. So call
  `setAuth` in every tab, whether it leads or not. The credentials are sent to no other tab and stored
  nowhere (`multitab/runtime.handoff.test.ts`).
- `wipe()` is never skipped for another attached tab. The leader removes the data directory before
  it gives up the lead, so no other tab opens the directory in between. Every other tab receives an
  `error` with `context.failure` `'store-wiped'` and its store closes, holding nothing to replay to
  a later leader; such a handle should be destroyed ("a wipe from a follower is not skipped, closes
  the other tab and lets the next user in"). The leader waits for those tabs to close before it gives
  up the lead, at most 5 s ("a tab that hears of a wipe late does not lead the wiped store"). A tab
  that sleeps for longer finds out from the registry (see "Where a store is kept"). So
  `wipe()` on the leader tab resolves after they have closed. On a closed handle, `inspect()`,
  `query()` and `applyChanges` reject and `wipe()` resolves ("every promise a handle returns settles
  in a tab whose store another tab wiped"), or rejects when the wipe that closed it failed ("a wipe
  whose directory cannot be removed rejects in every tab that asks for one"). A wipe whose leader
  goes away before running it is sent to the next leader, or run by the tab itself once it leads ("a
  wipe held by a follower whose leader died is run by that follower once promoted"). Either way the
  tab's boot is judged first, so a sign-out cannot delete a store that another user has taken over
  meanwhile. When the next leader cannot open the store, the registry may still name its owner and
  workspace. If they are those of the tab that asks, the wipe removes the directory without opening it
  (`multitab/runtime.registry.test.ts`, suite "the owner the registry names"). If not, no wipe runs
  there: that leader stops, a follower's `wipe()` waits for the next one, and the leader's own
  `wipe()` rejects and leaves the data directory as it is (`multitab/runtime.refused-tab.test.ts`,
  suite "a sign-out held by a tab of user A").
- `takeOver` counts for one boot. Once that boot is answered, the tab is judged by later leaders
  without it, so it cannot delete the store of a user who took over after it.

`createLocalStore` keeps its log in memory only, so it has no owner and takes no `userId`.

### Refuse a store that was offline too long

A revocation reaches a device when it connects. Someone who lost access and stays offline keeps the data
until then. An application can limit that time. Give the store core a limit, and tell the store each time
your server has confirmed the user's access:

```ts
// store.worker.ts
const createCore = createStoreCore({
  offlineLimitMs: 14 * 24 * 60 * 60_000, // two weeks
  projections,
  schema,
  submit,
  tables,
});
```

```ts
// page.ts
const response = await fetch('/session');
if (response.ok) await store.confirmAccess();

store.onLock((isLocked) => {
  document.querySelector<HTMLElement>('#connect-to-continue')!.hidden = !isLocked;
});
```

**It is a barrier in the application.** A locked store does not hand out its data. It does not delete or
encrypt it. A person with the browser profile can still read the files, and script on the origin can too.
It stops an ordinary user of your application. It does not stop someone who goes around the application.
See "What stays on disk".

- **What counts as contact** is yours to say, and only `confirmAccess()` counts. The package sees no
  connection, and a feed that is open and silent for a week may be contact or not. Call it as often as you
  like, in any tab. An application that sets the option and never calls it is locked once the limit has passed,
  online or not. The first boot with the option starts the count.
- **Past the limit the store is locked, in every tab.** `emit`, `query`, `applyChanges`, `syncState` and
  `inspect` reject with `StoreLockedError`. Every subscription gets an empty result, the rows of
  `createOptimisticStore` included. A `subscribeSyncState` listener gets its last `pending` with empty
  lists, and nothing if it subscribed while the store was locked. `resolveConflict` and the other answers to a reject are
  refused through `onWorkerError`, with `context.failure` `'store-locked'`. No write is sent, by the boot or by a
  retry either. `createStore` resolves as usual, so that you have a handle to unlock.
- **`confirmAccess()` unlocks it.** The subscriptions get their rows again, with the window last asked for,
  and the unsent writes are sent, which needs the `setAuth` of this session first. It rejects when the
  confirmation could not be stored. The store is then still locked, so call it again.
- **What works while it is locked:** `confirmAccess`, `setAuth`, `evict`, `evictProject`, `wipe` and
  `destroy`.
- **A sync that arrives while it is locked is refused.** `applyChanges` rejects and stores nothing. Await
  `confirmAccess()` before you start the feed, and deliver a refused batch again. A batch that was already
  being stored when the limit passed is stored to its end.
- **Other tabs.** One tab's `confirmAccess()` unlocks all. A new leader reads the stored times and is locked
  or not by them. A confirmation made while no tab leads is held for the next leader and counts from when it
  was made.

**When it is noticed.** The store core looks at the clock on every request, before a row leaves it, before
each write is sent, and once a minute. A device that sleeps runs none of these, and none of them lets
anything out after it wakes without looking first. A page has rows on the screen already, so it knows the
time at which the store locks and goes by its own clock. It looks when it becomes visible, is shown again or
gets the focus, before each frame of rows, on each call of the store, and every 5 s with the liveness
ping (`watchdog.intervalMs`). The first three run before the browser paints the page again, and the empty result is
delivered inside them. This does not wait for the worker or for a leader that still sleeps. A screen that
stays on through a sleep of the device, without any of those events, can show the old rows until the next
ping.

**What the clock can and cannot show.** The store keeps two times in `statebloom_meta`: the last contact and
the latest time its clock has shown. Each is written at most once a minute while the store is used, and by the call
that unlocks it, so after a boot the
limit can come up to a minute early.

- A clock that is more than five minutes behind the latest time locks the store, as the limit does. Setting
  it right again does not unlock an open store. A smaller step back is taken for a correction.
- A clock that was set back before the store was last used is not detected. The store has never seen the
  later time, so it cannot tell. A clock that is held near one time by steps of less than five minutes is
  not detected either.
- A clock set forward past the limit locks the store early. `confirmAccess()` unlocks it, before or after
  the clock is right again.

Without the option nothing is stored and nothing changes: `confirmAccess()` resolves and does nothing.
`offline-limit.test.ts` plays all of this with two and three tabs, and `offline-limit.browser.test.ts` wakes a
page whose worker does not answer, in Chromium, Firefox and WebKit.

### What stays on disk

PGlite keeps the store in files in browser storage, and deleting a row there is a logical delete: no
query returns it, but its bytes stay in the table files and the write-ahead log until Postgres
happens to overwrite them. Script on the origin, and anyone with access to the browser profile, can
read them.

| After                                                                | What stays in browser storage                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `evict` with `'teardown'`                                            | The intent log and the quarantine, and the synced rows if the store core keeps them. |
| `evict` with `'revoked'`, `evictProject`                             | The data directory, with bytes of the deleted rows, intents and quarantined writes.  |
| `evict` with `'revoked'` and `{ erase: true }`                       | Nothing of the store: its data directory is removed.                                 |
| A takeover (`takeOver`) with no tab of the previous user attached    | The data directory, now the new user's, with bytes of the previous user's rows.      |
| `wipe()`, or a takeover while tabs of the previous user are attached | Nothing of the previous store: its data directory is removed.                        |
| `wipe()` that rejected                                               | Possibly the whole data directory.                                                   |
| `wipeUser(userId)`                                                   | Nothing of any store of the user that has an owner in the registry.                  |
| `wipeUser(userId)` that rejected                                     | Possibly the whole data directories of the `left` stores, marked for removal.        |

After the last store is wiped, the registry's database stays, with the origin's salt and no entry. Neither
says anything of a user.

**Empty parent directories stay.** After the removal of `opfs-ahp://jane/notes`, the directory `jane` is
still there, and any script on the origin can list its name. The library does not know who made it. So if
you name a nested path, put no user id in any part of it. A directory the library names has no parent.

To erase the bytes of a revoked workspace, call `evict(workspaceId, 'revoked', { erase: true })`. Once
the workspace is revoked it does what `wipe()` does: it removes the data directory and closes the store
in every tab. If the tab closes between the two, the workspace is revoked and its bytes are still
there: boot the store and ask again.

`evictProject(projectId, { erase: true })` rejects with an `EvictError` whose `failure` is
`'erase-unsupported'`, and deletes nothing. The directory holds the unsent writes of the other
projects too, and there is no other copy of them. To erase one project, revoke it, `flush()` and wait
until `syncState()` reports no pending write, call `wipe()`, then boot and sync the store again.

To erase the previous user's bytes when no tab of theirs is attached, close every store on the
`dataDir`, call `removeDataDir(dataDir)`, then boot without `takeOver`.

`wipe()` needs no code of the application's for this. It covers PGlite's browser backends:
`idb://` (an IndexedDB database), `opfs-ahp://` and `memfs2opfs://` (a directory in the origin private
file system). `memory://` stores nothing. For any other `dataDir`, a file system path under Node for
example, `wipe()` deletes the tables and then rejects, because the application has to remove the
directory. `data-dir.browser.test.ts` writes a text to the store in Chromium, Firefox and WebKit, and
checks that no IndexedDB value or private file of the origin holds it after `wipe()`.

- **A failed removal.** `wipe()` waits 5 s for whatever still has the directory open, such as a tab
  that opened it without `createMultiTabRuntime`, then rejects. To try again, call `wipeUser(userId)`,
  which removes the user's other stores as well, or boot the store of that user and workspace: the boot
  finishes the removal first, or rejects. For a `dataDir` of your own, `removeDataDir(dataDir)` tries again too; the registry keeps its
  mark until the next boot. A browser cannot take back a requested IndexedDB deletion: it finishes it
  once the last connection closes, and a boot of the same `dataDir` waits for that.
- **A host without `createStore`.** One that calls `wipeStore` on its own engine closes the engine
  and then calls `removeDataDir(dataDir)`, with no other tab on the directory.
- **What it does not promise.** The removal takes the files out of reach of script. Whether and when
  the browser and the disk overwrite the freed bytes is up to them.
- **Stores inside another's directory.** `opfs-ahp://` and `memfs2opfs://` share one directory tree.
  Removing `memfs2opfs://notes` deletes the files Postgres keeps there and leaves everything else in
  `notes`, such as the store `memfs2opfs://notes/archive`. When a store sits among those files, under
  a name Postgres or PGlite uses itself (`notes/base`, or `notes/data` for `opfs-ahp://notes`), the
  removal rejects and deletes nothing. It also rejects for a `memfs2opfs://` directory with such
  names but no `PG_VERSION`, which an interrupted first boot can leave. Use sibling paths
  (`notes-a`, `notes-b`) to avoid both; an existing nested store needs no move unless its
  name collides (`data-dir.browser.test.ts`, suite "removeDataDir").

### When the browser may delete the store

A browser that runs short of space may delete everything an origin stored, unsent writes that `emit`
reported as saved included. `navigator.storage.persist()` asks it not to. The library never asks by
itself. The handle of `createStore` has what an application needs to ask and to notice:

- `store.durability()` reads `navigator.storage.persisted()` and answers `'persistent'`, `'best-effort'`
  or, for a `memory://` store, `'memory'`.
- `store.requestDurability()` calls `persist()` and then answers the same way. No write waits for it.
- `store.created` is `true` when this boot made the store.

What the engines did with `persist()` in a test profile of Playwright 159 (Chromium and Firefox) and 27.2
(WebKit):

| Engine   | What `persist()` did                                                                             |
| -------- | ------------------------------------------------------------------------------------------------ |
| Chromium | Answered `false` at once. A profile with history of the site can be granted, without a question. |
| Firefox  | Asks the user. The promise stays open until the user answers.                                    |
| WebKit   | Answered `false` at once.                                                                        |

So call `requestDurability()` at a moment your application chooses and has explained, and do not
`await` it before anything the user waits for.

**`persistent` does not mean kept in Safari.** Safari deletes the script-writable storage of a site the
user has not used for seven days of browser use. That this rule respects `persist()` was not shown.

**A cleared store looks like a new one.** IndexedDB, the origin private file system, `localStorage` and
the registry of stores are one bucket, and a browser clears a bucket as a whole. Nothing in it can
survive to say that there was something before. Compare `store.created` with something outside it: what
your server knows of the user, or a cookie your server set. A cookie written by script is deleted by the
same Safari rule. `created` is also `true` after `wipe()`, after a takeover and on every boot of a
`memory://` store, and `false` in a tab that joined a store another tab had open. A core of your own says it
with `created` on its `ready` event, or the handle reports `false`.

`syncStatus` of `@statebloom/ui` takes the answer as `durability` and says so while the user is offline
(see "Showing it to the user").

## Bring your own entity

Wiring a new entity (your own projections, commands, and overlay descriptor) onto the
kernel is shown end to end, as a worked and executable example, in
[`examples/reference-consumer`](../../examples/reference-consumer):

```bash
pnpm --filter reference-consumer test
```

Its store core, `createBookmarkCore` in `bookmark-store.ts`, is `createStoreCore` with the app's
schema, table, projections and submit port. The boot is `bootCoordinator`'s, with the signed-in
`userId`. It loads the intent log from the store,
queues a write that was in flight when the app stopped again (in memory; its row stays `pending`),
and starts sending the queued writes, so a write made offline or in flight is sent once after a
reload ("reference consumer: unsent writes survive a reload"). A coordinator built with
`createWritePathCoordinator` over an empty log still shows those writes, because the SQL overlay
reads the `intents` table, but never sends them.

The core writes the sync feed into the `bookmarks` table with `createBaseTableSink`
wrapped in `createSyncBackSink`, so a row delivered late does not regress the table and a server
delete or `reset` removes rows from both the table and the coordinator ("reference consumer: the
synced table follows the feed").

### Your tables and the library's

A `ClientSchema` holds your tables, a version, and `entities`: each table you write to through
intents, with the column that holds the id of its rows.

```ts
// schema.ts
import type { ClientSchema } from '@statebloom/local-first';

export const schema = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);`,
  version: 1,
} satisfies ClientSchema;

export type AppTable = keyof typeof schema.entities;
```

The library creates its own tables in the same database: `intents`, the log of the writes made on
this device, `statebloom_meta`, `statebloom_intent_quarantine` and, while a large snapshot is applied,
`statebloom_staged_rows`. Do not declare them. A schema
that does is refused with `ClientSchemaError` (`failure` `'client-schema'`), whose message says what
to remove, and so is a name in `entities` that the `sql` does not define. Nothing in the store
changes (`intent/table.test.ts`).

- **Every write names its table.** `emit` takes `entityTable`, and it is stored with the write. The
  SQL overlay, the sync-back sinks and the coordinator use it to tell the writes of several tables
  apart. A table that `entities` does not name is refused before anything is stored.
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
  `listRejects`. The same goes for the rows under that comment, if their table names it as parent.
  Writes to other rows are still sent. Without `parent`, writes to different tables do not wait for
  each other. The parent table must be in `entities` too, and may be the same table. The stored log
  does not change, so you can add `parent` without a new `version`
  (`intent/coordinator.parent.test.ts`).

- **TypeScript checks the name** where the store is given the names: `createStore<AppTable>(…)` on
  the
  page, which needs only the type, and `bootCoordinator`, which reads them from the `schema`. A page
  store without the type argument accepts no write.
- **Your id column decides the id scheme.** `intents` holds ids as text. An entity id is read as the
  type of the id column of its table and stored as that column prints it, so `uuid`, `integer` and
  `text` (a ULID, a nanoid) all work, and an id the type does not accept rejects the `emit`. A
  workspace id is text of any form. Two spellings of one UUID are the same workspace. Do not change
  the type of an id column while a store may hold unsent writes to it: the overlay query of that
  table then fails on their old ids.
- **The library upgrades its tables itself.** `intents` has a version of its own, apart from your
  schema's. A release of the library that adds a column to it keeps your unsent writes and your
  synced rows. An older bundle that meets the newer table is refused with `SchemaDowngradeError`
  and changes nothing.

`intents` can be read in a query of your own, but its columns may grow with a release.

## Sync and conflict policy

This section states what the package does and does not do when a write meets a server. Each claim
names the code or test that proves it; paths are relative to `src/`. The same statement is on the
docs site as [Sync and conflict policy](https://docs.statebloom.dev/local-first-sync/).

### Conflict policy: the server decides, the client never merges

- A write is an intent that carries the `expectedRevision` of the row it was computed against
  (`intent/machine.ts`, `NewIntent`). The server compares it with the row's current revision.
- A stale revision comes back as a `conflict` result with the server's current row. The intent is
  rejected, the optimistic overlay stops applying so the projection returns to the server value, and
  the conflict is recorded. The change is never applied silently. Proof: `intent/machine.test.ts`
  ("I4: a stale expectedRevision surfaces a conflict and never silently applies"),
  `intent/coordinator.test.ts` ("surfaces a conflict from the API and rolls the projection back to
  base").
- `resolveConflict` (`intent/conflict.ts`) lists the fields whose attempted value differs from the
  server's and the revision gap. What happens next is the application's choice: the coordinator keeps
  the conflict until `resolveConflict(intentId)` clears it, and an overwrite is a new intent emitted
  at the server's revision (`intent/coordinator.test.ts`, "exposes surfaced conflicts and resolves
  them").
- An answer takes effect once it is stored. Until then the write counts as pending and keeps
  showing. The answer and what it does to other writes (the revision it rebases them onto, or the
  refusal of the edits that waited for a refused create) are one atomic write. When that write
  fails, `flush` rejects, nothing is announced, and the next flush sends the write again by its
  `intent_id` (`intent/bindings.test.ts`, suite "an answer that is not stored"). Dismissing a
  conflict or a refusal, and discarding an unanswered write, delete the row first in the same way:
  if the delete fails the call rejects, the write stays listed, and the call can be made again
  (`intent/bindings.test.ts`, suite "a dismissal the store does not take").
- A refusal that is not a conflict (a 4xx or 5xx other than the retryable statuses) reverts the
  overlay and is recorded as a reject until `acknowledgeReject` (`intent/coordinator.test.ts`,
  "surfaces a plain reject"). A retryable status (408, 429, 502, 503, 504) keeps the overlay and
  requeues the write. That write waits out the server's delay, counted from the end of the flush,
  then the coordinator flushes it again; a flush that runs sooner does not send it, and goes on with
  other entities' writes (`intent/bindings.test.ts`, "408/429/502/503/504 -> retry";
  `intent/coordinator.test.ts`, "requeues on a retry verdict (load shed), preserving the optimistic
  overlay, and auto-replays after the scheduled delay" and "waits out a retry verdict before sending
  it again, even when another flush runs first").
- A 429 limits every write, so it also ends the flush. Nothing is sent until its delay is over, and a
  `flush` the application calls sooner sends nothing either; then the coordinator goes on with the
  queue in order. A submit port of your own asks for this with `rateLimited: true` on its `retry`
  result (`intent/coordinator.retry.test.ts`, suite "a rate limit").
- An attempt fails when `submit` throws or the server answers with a retryable status. It counts only
  in a flush in which the server accepted or refused another write. When it decided none, the device
  is offline or the server is down, and every write is sent again until that ends, however long it
  takes. So a write that is alone in the queue is retried without end and is not listed as unanswered
  (`intent/coordinator.retry.test.ts`, suite "the attempts that count towards the cap").
- A write with `DEFAULT_RETRY_ATTEMPT_CAP` (3) failed attempts that count is listed by `listRejects` with
  `reason` `'unanswered'`, beside the plain rejects (`reason` `'refused'`). It stays queued and its
  overlay stays, the later writes to its entity wait behind it (it was sent, so even a write over
  every field it wrote does not replace it), and no flush sends it until the user chooses: `retryUnanswered` sends it again with its attempts reset, `discardUnanswered` drops
  it and reverts its overlay. `acknowledgeReject` does not drop it. In a worker, the store handle's
  `retryUnanswered` and `discardUnanswered` send requests of those kinds, which the store core
  passes to its coordinator, and the handle's `subscribeSyncState` lists the write (see "Showing it
  to the user"). The unanswered state is kept in memory only: its row stays `pending`, so after a reload the
  write is queued again, sent by the next flush, and listed again if it reaches the cap again
  (`intent/coordinator.test.ts`, suite "a write that keeps failing").
- Between two queued local writes to one entity, a later write replaces an earlier one only when it
  writes every key the earlier one wrote and the earlier one was never sent. Otherwise both stay
  queued, in order, each with its own `expectedRevision` (`intent/machine.ts`, `supersededBy`;
  `intent/coordinator.test.ts`, "an offline edit survives the next edit of a different field;
  same-field edits still supersede; durable rows match memory"). The replacement is stored and the
  replaced writes are given up in one statement: a crash or a failed save leaves the earlier writes
  stored and queued, and a rejected `emit` never costs a write saved before it
  (`intent/bindings.test.ts`, suite "replacing an unsent write").
- The coordinator deletes the writes that will never be sent or shown again, from the log and from
  `intents`, by itself: a replaced write (`superseded`) and a cancelled one (`abandoned`) at the
  end of every `flush` and `applySyncBatch`, and at boot, where `bootCoordinator` deletes those rows
  before it reads the log and then collects a `confirmed` write that the seed `base` already
  holds. After a reload the coordinator has no base row of an entity until the feed sends it, so for a
  `confirmed` write of such an entity it compares the revision of the stored row
  (`intent/bindings.collect-synced.test.ts`). Name the revision columns that are not `revision` in the
  `revisionColumns` of `bootCoordinator`; `createStoreCore` takes them from its tables. A write replaced by an emit that is still being stored stays until that emit succeeds. A
  queued or in-flight write, one that was sent and not answered, and a listed conflict or reject are
  never collected. `gc()` runs the same collection; an application does not need to call it
  (`intent/coordinator.test.ts`, suite "automatic garbage collection"; `intent/bindings.test.ts`,
  suite "bootCoordinator reclaims the log").
- A write that was sent and is queued again (the transport failed, its response was lost, or the
  server answered with a retryable status) is never replaced, because the server may already have
  applied it. It is sent again with its `intent_id`, and the later write is sent after it
  (`intent/machine.test.ts`, "a queued intent that was sent before"; `examples/reference-consumer`,
  "the next edit of the field queues behind it: the server sees it replayed, then the edit at the
  revision it produced" and "the same across a reload between the lost response and the next
  flush").
- A write queued behind another write to the same entity is rebased onto the revision the earlier
  write produced only when both expected the same revision and the earlier write's ack proves the
  one it produced: an ack with
  `rebaseSiblings: true`, which `createHttpIntentSubmitPort` returns only when the adapter's
  `readAck` says so. The rebased revision is written to `intents` with the ack, so a reload before
  the queued write is sent keeps it (`intent/bindings.test.ts`, "keeps the revision its predecessor
  ack rebased it onto across a reload before its flush"). A foreign write in between still conflicts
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
  entity's `confirmed` intents from the log and from `intents`, so an acknowledged create whose
  row was deleted or left the synced scope before it was delivered stops showing. Writes the
  server has not answered (`queued`, `pending`) stay and are decided by its answer
  (`intent/bindings.test.ts`, "collects a confirmed create whose row never synced, in memory and
  durably"; `examples/reference-consumer`, "stops showing the row, in the overlay, in the log and
  after a reload"). A `delete` that arrives while the entity still has writes the server has not
  answered is remembered in memory until a row for the entity arrives or none of those writes is
  left: a write the server then confirms is collected at the end of that flush
  (`intent/bindings.test.ts`, suite "a delete that arrives while the create is unanswered").
- A `reset` starts a snapshot of the table that may span several batches, and the feed ends it
  with a `snapshot-end` change after the snapshot's last row (`RowChange` in
  `sync/sync-source.ts`). `createSyncBackSink` records the entities the snapshot delivers. At
  `snapshot-end` it collects, from the log and from `intents`, the `confirmed` intents of every
  entity whose create was confirmed before the `reset` arrived and that the snapshot did not
  deliver. A create confirmed while the snapshot arrives is kept, since its row may come after the
  snapshot; a batch before the marker collects nothing. The record is in memory: a reload during
  a snapshot, or a second `reset` before the marker, restarts it, and a marker with no `reset`
  since the sink was created collects nothing. A feed that never sends `snapshot-end` gets no
  collection at a `reset` (`intent/bindings.test.ts`, suite "createSyncBackSink and the end of a
  snapshot"; `examples/reference-consumer`, "stops showing the row at snapshot-end, in the
  overlay, in the log and after a reload"). When one coordinator serves several overlaid tables, a
  snapshot collects only the creates of its own table.
- Several overlaid tables can share one intent log. A table shows only the writes emitted with it as
  their `entityTable`, also when two tables have an entity with the same id
  (`projection/entity-overlay.shared-log.test.ts`). The coordinator knows an entity by its table and
  its id too: a write to task 7 neither replaces, holds back nor hides one to note 7, and
  `project(table, id)` and the `base` rows of `bootCoordinator` name the table
  (`intent/coordinator.tables.test.ts`). A `reset` drops the seeded rows of its own table that the
  new snapshot omits (`intent/bindings.sync-base.test.ts`).
- Over `createBaseTableSink`, `createSyncBackSink` writes each chunk of a batch and deletes the intents
  it collects in one transaction, and the coordinator adopts the chunk once that is stored. A store that
  stops at any moment boots with all of a chunk or none of it, and a snapshot is there whole or not at
  all (see "What a sync holds up"). When a transaction fails, `applyChanges` rejects, the table,
  `intents` and the coordinator are as the chunk before left them, and the same batch delivered again
  does the rest (`intent/coordinator.crash.test.ts`; `intent/bindings.sync-base.test.ts`).
- A base sink of your own takes part in this with an `applyChangesWith` method
  (`TransactionalSyncSink`): it runs the function it is given in the transaction that writes the
  batch, which is then one chunk. To have several, implement `ChunkedSyncSink`. One without it keeps three steps, each stored by itself. First the `confirmed` creates that
  the batch leaves deleted, or that a snapshot it completes did not deliver, are deleted, so a crash
  later cannot leave such a create showing after the next boot (`intent/bindings.test.ts`, "leaves no
  confirmed create for the next boot when the process dies after the base table wrote a delete").
  Then your sink writes. Then the other intents the batch collects are deleted. If one of them fails,
  `applyChanges` rejects and the coordinator has not adopted the batch; the table may already hold it.
  Deliver the batch again, which has to be safe with your sink.
- `createSyncBackSink` and `createSyncBackSinks` read the key and version of each synced row from
  `idColumn` and `revisionColumn` (defaults `'id'` and `'revision'`). Pass the same names as the
  table's `EntityOverlayDescriptor`, one pair per `SyncBackSinkEntry`; an upsert without a string
  or integer id, or without a numeric revision, in those columns is skipped with one `console.warn` per
  batch. An integer id is the entity id its text gives: `7` is the row of a write to `'7'`.

There is no CRDT, no operational transform and no automatic field-level merge. Concurrent edits to
different fields of one row still conflict, because the revision is per row.

### The server is bring-your-own

The package ships no server, no wire format and no transport. The application supplies:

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
  and an edit of an existing row with `expectedRevision` 0 throws. A server that numbers from 0 must
  add one before its rows reach the client. Submits are replayed after a crash, so the server must treat
  a repeated `intent_id` as the same write (`intent/bindings.ts`, `bootCoordinator`).
- Retention of `intent_id`. An unacknowledged write is replayed with no age limit: it stays in the
  store until a `flush` gets an answer, however long the client was offline or closed. The server
  must remember an applied `intent_id` for at least the longest offline period the application
  supports. A client that returns later than that, holding a write the server applied but never
  acknowledged, gets it judged as new: a create is refused as a duplicate key and listed as a
  reject, and an edit conflicts with the revision it produced itself. State that period to users,
  or keep the ids as long as the rows they wrote.

### Schema changes discard the local database

The client schema is a DDL string plus a version number, both owned by the application
(`ClientSchema`, `schema-loader.ts`). The loader creates tables with `CREATE TABLE IF NOT EXISTS`,
so it never alters an existing table. It stamps the version and a hash of the DDL in
`statebloom_meta`. The library's own tables, the intent log among them, are not part of this: see
"Your tables and the library's".

- `discardStaleSchema` compares the stamped version and DDL hash with the current ones. When the
  stamped version is lower, or the same with a different hash, it drops every table the DDL defines
  and the version stamp, and the application reloads the schema and re-syncs from the server. It
  does not migrate rows. The intent log stays, with every unsent write and every conflict still to
  be resolved, and so do the owner and workspace stamps (see "Users and sign-out") and the intent quarantine
  (below) (`schema-loader.test.ts`, "drops the tables of the schema and leaves the intent log" and
  "keeps every row of the log as it was across a version bump"). A fresh database or one at the
  current version is left alone (`schema-loader.test.ts`, "leaves a fresh DB and a same-version DB
  untouched"). A changed DDL under an unchanged version is stale too (`schema-loader.test.ts`,
  "drops the tables when only the DDL changed"); comment and whitespace changes are not, and a
  database stamped before the hash existed is judged on its version alone. The result says why it
  discarded (`reason`: `'version'` or `'ddl-hash'`).
- A schema version only goes up. A store stamped with a higher version than the booting schema's
  was written by a newer version of the application: `discardStaleSchema` and `bootCoordinator`
  throw `SchemaDowngradeError` before anything is dropped, loaded or sent, and the store stays as
  the newer version left it (`schema-loader.test.ts`, "refuses a boot with an older schema version
  than the stored one, and changes nothing"). A store core reports it as an `error` event whose
  `context.failure` is `'schema-downgrade'`, on which `createStore` rejects with
  `SchemaDowngradeError`. The application asks the user to reload, so the newer bundle boots
  (`examples/reference-consumer`, "a store a newer version of the app wrote is refused with a
  notice and kept as it was").
- A write to a table that a new schema no longer defines, or no longer names in `entities`, stays in
  the log and is still sent. No overlay shows it.
- A row that does not parse as an intent when a boot loads the log, such as one with a `status` that
  is not one of the six this version knows, is moved whole, as jsonb, to the intent quarantine,
  `statebloom_intent_quarantine`, in one transaction. The SQL overlay then stops showing a write
  that can never be sent. Each entry holds the original row, the columns that failed and how (never
  their values), the schema version stamped when the row was in the log, and when it was quarantined
  (`schema-loader.test.ts`, "a boot keeps the good intents, quarantines an unparseable row whole and
  reports it"; `intent/bindings.test.ts`, "moves it from intents to the quarantine: the overlay
  stops showing it and the boot reports it"). Nothing in the quarantine is sent.
- `readQuarantinedIntents` returns the quarantine's entries, `countQuarantinedIntents` their number
  and `deleteQuarantinedIntents` removes entries by id, so an application can show "N changes could
  not be restored" and let the user export or dismiss them. A later discard keeps the quarantine;
  `wipe()` and a takeover delete it (`schema-loader.test.ts`, "survives a later discard; a takeover
  and a wipe remove it"), and so does revoking the workspace. Revoking a project deletes part of it
  (see "Offline behaviour").
- `bootCoordinator` takes the `schema`. The boot then checks the store's owner and workspace, finishes a revocation
  that was interrupted (see "Offline behaviour"), discards a stale schema, creates or upgrades the
  library's tables, loads the schema and stamps the new version in one transaction, then rehydrates
  the log and starts a `flush` of the queued writes without
  awaiting it (`schema-loader.test.ts`, "discards a stale schema and flushes the writes the log
  kept", and the suite "bootCoordinator schema upgrade is one atomic unit"). A boot that stops or
  fails inside the transaction leaves the previous schema, its rows and the log as they were, and
  the next boot retries the upgrade. An application that loads its schema itself calls
  `upgradeSchema(engine, schema)`, in place of `loadSchema`, and passes `bootCoordinator` the
  schema's `entities` instead. `upgradeSchema` discards and loads in one transaction, without the
  owner check, which the boot after it makes (`schema-loader.test.ts`, suite "upgradeSchema, the
  upgrade of a caller that boots without `schema`").
- `bootCoordinator`'s `onBootReport` receives what the boot did: the stale-schema check (whether it
  discarded, and why), the number of rows quarantined when the log was loaded, and the interrupted
  revocations it finished (`revoked`). It is called before the coordinator is built and before
  anything is flushed. The library logs nothing about these.

### Offline behaviour

- Reads and writes go to the local PGlite store, so they need no network. An emitted intent is
  persisted before the coordinator's `emit` resolves (`intent/coordinator.test.ts`, "runs command →
  intent → ack → sync-back → GC, persisting each transition"), and so before the store handle's
  `emit` resolves: the store core answers each `emit` request with an `emitted` event once its
  coordinator's `emit` resolved. When the write was not stored, `emit` rejects with `EmitError`
  (`failure` `'not-stored'`, fixed text); when the store closes (`destroy`, `wipe`, another tab's
  wipe) or the worker stops answering before the answer, it rejects with `failure` `'closed'` or
  `'unresponsive'`. With `createMultiTabRuntime`, a write a follower tab holds while its leader
  changes is stored by the next leader, and its `emit` waits for that answer (`client.emit.test.ts`;
  `multitab/runtime.owner.test.ts`, suite "StoreHandle.emit across tabs"). A `query()` or
  `inspect()` whose request the store core rejected rejects too.
- A flush nobody awaits, the coordinator's own after a failed attempt and `bootCoordinator`'s at
  boot, reports its failure (a store that cannot write an intent's status) to `onFlushError`; the
  writes stay queued (`intent/coordinator.test.ts`, suite "flush failures reach the application";
  `intent/bindings.test.ts`, "hands a failure of its boot flush to onFlushError, and the write stays
  queued").
- If `submit` throws, the intent returns to `queued`, the error goes to `onSubmitError`, and the
  flush goes on with other entities' writes; later writes to the same entity wait behind it. The
  next `flush` replays it (`intent/coordinator.test.ts`, "requeues a pending intent when the
  transport fails, then replays it on the next flush" and "sends the other entity in the same flush
  and holds the later write to its own entity"). The coordinator runs that flush itself, 2 s later,
  when the server accepted or refused another write in the same flush. When every submit throws, the
  device looks offline: the application calls `flush` on reconnect
  (`intent/coordinator.retry.test.ts`, suite "a write that is listed as retrying"). Its row in
  `intents` stays `pending`, the status
  the next boot reads as "sent before", as it does after a retryable status. A throw counts toward
  the retry cap by the same rule as a retryable status (see "Conflict policy"), so a write is not
  listed as unanswered for having been made offline ("does not count a throw while every submit of
  the flush throws: an offline write is never surfaced").
- A submit that gets no answer within `submitTimeoutMs` (`DEFAULT_SUBMIT_TIMEOUT_MS`, 30 s) counts as
  one that threw, with a `TimeoutError`, so a request that hangs after a network change does not hold
  the queue. The coordinator aborts the `signal` it gave the port. `createHttpIntentSubmitPort` passes
  it to your `send` as `request.signal`: give it to `fetch`, so the request is cancelled. An answer
  that arrives later is ignored, and the replay of the write brings it again
  (`intent/coordinator.retry.test.ts`, suite "a submit that never settles").
- A write's `change` must read back from JSON as it was, because `intents` stores it that way.
  `emit` drops keys holding `undefined` (the base value then shows) and stores `-0` as `0`, at any
  depth. It rejects, changing nothing, a change holding `NaN` or an infinity, `undefined` or a hole
  in an array, a function, symbol or bigint, an enumerable symbol key, a `toJSON` method, a cycle, or any object that is not a plain object or
  array: a `Date`, `Map`, `Set` or class instance, for example. Write a date as its ISO string
  (`intent/coordinator.test.ts`, "emit and a change JSON cannot store").
- Queued writes survive a reload and are sent in the order they were made, a create before its edits
  (`intent/bindings.test.ts`, "sends the create before the edit after a reload, and both confirm"
  and "replays same-millisecond edits in emit order after a reload"). A write that was in flight
  when the worker died is returned to `queued` on boot and sent again (`intent/bindings.test.ts`,
  "replays a write the worker died holding in flight, and keeps its optimistic overlay").
- Durability is that of the `dataDir` given to the engine; an in-memory directory does not survive a
  reload. On a persistent one, a resolved `query`, `exec` or `transaction` of the engine is in browser
  storage, so it outlives a tab closed right after: an eviction, a sync batch or a schema boot
  included (`data-dir.browser.test.ts`, suite "a worker killed right after a commit"). PGlite does
  not write to storage after a commit (PGlite issue 1065), so the engine's `transaction` does. A core
  that calls PGlite itself has to call `syncToFs()` after its own transactions.
- **When storage refuses a write** (a full disk, for example), PGlite has committed it already and is
  ahead of storage. The call rejects with `StorageFlushError`, whose `cause` is the browser's error.
  Before the next call runs, the engine closes PGlite and opens it again from storage, so no query
  reads what was not stored and no later flush stores it (`engine.test.ts`, suite "PgliteEngine after
  a flush that failed"). An `emit` then rejects as `'not-stored'` and its write is neither shown nor
  sent, now or after a reload; an answer, a dismissal, a sync batch or an eviction can be made again
  (`intent/coordinator.crash.test.ts`). While storage keeps refusing, every call after that one
  rejects, reads included, and each one tries again.
- The engine's `read` is `query` for one statement that only reads. It skips the write to storage that
  PGlite makes after every statement, a `SELECT` included, and runs in a read-only transaction, so a
  statement that would write rejects (`engine.test.ts`, suite "PgliteEngine.read"). A projection's
  queries go through it.
- The coordinator stores one step at a time, in call order, and reports a step once it is stored. An
  `emit` is the exception: the coordinator's `project` and `syncState` follow it at once, and go back
  if it is not stored. A write says `pending` once its row does, and is sent after that.
- The package does not detect connectivity. The application calls `flush` on reconnect and at boot
  (`intent/coordinator.ts`, retry notes on `IntentRetrying`).
- Leaving a workspace (an `evict` request with `reason` `'teardown'`, the default; the
  coordinator's `evictWorkspace(workspaceId)`) keeps its intent log, unsent writes
  included, and the intent quarantine: the coordinator stops serving the workspace in memory, and
  the next boot of the workspace sends those writes. Whether its synced tables are deleted is the
  store core's choice (`intent/coordinator.test.ts`, "teardown drops the log in memory and keeps
  every durable row, unsent writes included"; `examples/reference-consumer`, "a teardown keeps the
  unsent write, and the next boot of the workspace sends it").
- A confirmed access withdrawal (`reason` `'revoked'`) is `revokeWorkspace`
  (`@statebloom/local-first/internal`), which a store core calls instead of `evictWorkspace`.
  `createStoreCore` does, with the columns of its table map. A core of your own passes them:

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

  One transaction deletes the workspace's intents, unsent writes included, the whole intent
  quarantine, its rows in the tables listed with a column, and every table that an earlier schema
  version defined and `schema` does not. The coordinator drops the workspace from memory once that
  has committed (`revoke-workspace.test.ts`). It deletes logically, as `evictProject` below does: see
  "What stays on disk".
  - `scopedTables` lists every table of the schema: the column with the workspace id, or `null` for
    a
    table that is not scoped to the workspace, whose rows stay.
  - It rejects with `RevokeWorkspaceError`, whose `failure` says why. `'unlisted-table'` (the list
    leaves out a table the schema defines) and `'other-workspace'` (the id is not that of the store's
    workspace) delete nothing. `'unknown-table'` means that the store was written before the record
    of its tables existed and holds a table nothing accounts for: all the rest is deleted, that table
    is kept, and `wipe()` removes it with the store. List the table to account for it.
  - A UUID matches in upper case, without hyphens or in braces too.

- **A revocation that fails or is interrupted** (a closed tab, for example) is finished by the next
  boot. `revokeWorkspace` and `evictProject` first store a record in `statebloom_meta`: what is
  revoked, and the table map they were given. One transaction then deletes the data and the record.
  A boot that finds a record finishes it after the owner and workspace check, on the tables the record names, and
  before it changes the schema, loads a write or sends one. So it also works when the new version of
  the application has renamed the project column (`revocation.test.ts`, suite "a store stopped
  anywhere in a revocation"). A teardown stores no record.
  - `store.evict(id, 'revoked')` and `store.evictProject(id)` return a promise. It resolves when the
    intents, conflicts, quarantined writes and synced rows are gone from storage. It rejects with
    `EvictError` (`failure` `'not-deleted'`) when the deletion failed, and with `'closed'` when the
    store closed first. The data may then still be readable until the next boot. Ask again to have it
    done now. Repeating a revocation that succeeded deletes nothing more.
  - A tab that closes before the record is stored leaves nothing behind. The promise did not resolve,
    so the application asks again after the next boot.
  - A boot that cannot finish the revocation rejects and serves nothing. A map that names a table or a
    column the store does not have is refused before the record is stored, so it cannot cause that.
  - A record has no time limit. A takeover and a wipe drop it. If the user gets access back after a
    revocation failed, ask for the revocation again until it resolves, then sync: otherwise the next
    boot deletes the new rows.
- Revoking one project (`evict-project`): `evictProject` (`@statebloom/local-first/internal`)
  deletes, in one transaction, the project's rows and the intents for its entities, unsent writes
  included: the entities of its rows (the project itself, a `kind: 'self'` entry such as `projects`,
  and the likes of its `tasks` and their `comments`), and its creates that have not synced yet,
  found by the project column or pivot key in their `change`. Once an entity has a synced row, the
  row decides: a task that moved to another project keeps its writes, even with its create still in
  the log. An id is compared only with the ids of the table it refers to: a write names its table
  (`entityTable`), and the map says what its columns refer to. So with integer ids, revoking project
  7 leaves alone task 7 of another project, and a comment with the id of one of its tasks
  (`evict.test.ts`, "with ids that are unique only per table"). In a column the map does not
  declare, a UUID or another string counts when it is an id of the project, and a number never does.
  A store core calls it with its coordinator, which drops the same writes from memory:
  `await evictProject({ coordinator, engine, projectId, scopedTables })`, then answers a request that
  has a `requestId` with `answered`. None of those writes is sent, overlays or is listed as a conflict
  or a reject (`evict.test.ts`, "evictProject and the intent log").
  In the same transaction it deletes the quarantined rows that name the project or one
  of its entities, and those it cannot attribute to any project, because they may hold the project's
  content. A quarantined row stays only when it is attributable to another project: by its entity,
  by a project column or by a pivot key (`evict.test.ts`, "evictProject and the intent quarantine").
  One with no usable `entity_table` has no entity to go by. A quarantined create of the project also
  ties logged writes to it: the edits of its entity, and the creates that depend on it (a comment on
  a quarantined task), are evicted too. A synced row whose pivot has no row here (a
  comment that arrived before its task) goes when a create of the pivot, logged or quarantined, puts
  it in the project (`evict.test.ts`, "evictProject and rows on a task with no synced row"). A UUID
  matches in upper case, without hyphens or in braces too; any other id matches exactly. An edit in
  the log of an entity with no row, and no create left in the log or the quarantine, names no
  project and is not evicted, and neither is a synced row whose pivot is such an entity. A create
  emitted while the eviction runs is not evicted either: the next flush sends it and the
  server refuses it. Conflicts and the feed have their own rules below. Each `kind: 'direct'` and
  `kind: 'via-pivot'` entry sets `idColumn`: the column naming its rows' entities, or `null` for a
  table whose rows are not entities the intent log writes to (a link table with no single id
  column).
- **Conflicts of a revoked project.** A conflict holds the server's row, and that row can be in the
  project when the local one is gone or still names another project. `evictProject` reads it with the
  rule of the quarantine: the conflict is deleted when the row names the project or one of its
  entities, and when it cannot be attributed to any project, such as a comment whose task is not in
  the store. It stays when it is attributable to another project. An entity whose own row is in
  another project keeps its other writes, and only the conflicted one goes. An entity with no row
  that a conflict puts in the project loses all its writes
  (`evict.test.ts`, "evictProject and the conflicts of the project").
  - A write that was on the wire during the revocation can still be answered with a row of the
    project. It is then stored as a plain refusal without that row: `listRejects()` lists it and
    `listConflicts()` does not. The coordinator knows this until the store closes, and so does the one
    of the boot that finished an interrupted revocation. The record is gone with the data, so any
    later boot stores the answer to a repeated write as it comes. The server has to check access before
    it repeats a conflict, and must not put a row in it that the user may no longer read.
  - What cannot be attributed: the user's own `change` that moves an entity of another project into
    the revoked one stays, since it holds the project's id and the user's words only. A late answer
    whose row names only something that is not in the store (that comment again) is stored whole.
    The other writes to a row of a `kind: 'pivot-endpoints'` table stay, since such an entry names no
    entity.
- **Stop the project's feed first.** `evictProject` deletes what the store holds when it runs, and
  once it is done nothing remembers that the project was revoked. A sync batch applied after it, one
  already queued behind it included, writes the project's rows again. The host stops the project's
  feed, waits for the batches it has sent, and then asks for the eviction. With `createMultiTabRuntime` a
  revocation waits for a batch that is being applied. When a core runs one between two chunks of a
  batch, the rest of the batch is not stored: the staged rows are deleted with the project, and
  `applyChanges` rejects, for every table given to `createSyncBackSinks`. So those rows do not come back
  with the end of the snapshot (`intent/coordinator.crash.test.ts`, suite "a batch of several chunks").
- **Tables of earlier schema versions and one project.** `evictProject` reaches the tables of the map
  it is given and no other, so the rows of a table that a new schema version no longer defines stay.
  An application that retires a project-scoped table drops it in the same version, with
  `DROP TABLE IF EXISTS` on its engine after the boot.
- `wipe()`, and `wipeUser` for each store of a user, deletes the store's tables and intents, including unsent writes, the
  intent quarantine and its owner and workspace, and removes the data directory, so the next user starts empty
  (`schema-loader.test.ts`, suite "wipeStore"; `data-dir.browser.test.ts`).

### Showing it to the user

This section is about `@statebloom/ui`, which ships two primitives for the states above. They take
plain data and callbacks and do not import `@statebloom/local-first`; the write-path coordinator,
the worker store handle and `createLocalStore` fit their `store` option as they are. The
`@statebloom/ui` README, "`rejectNotice` and `syncStatus`", has the details.

Both render from one read, the coordinator's `syncState()`: `pending`, the number of writes the
server has not confirmed (queued or sent, unanswered ones included), `rejects` (`listRejects()`)
and `retrying` (`listRetrying()`). The coordinator's `subscribeSyncState(listener)` calls the
listener with the new state after each change, once per turn of the event loop, and not again for
an equal state. Each state holds the whole `retrying` list. So while more than 16 writes are on it, a
flush that gets them accepted reports after every 16th part of those left, and when it ends
(`intent/coordinator.retry.test.ts`, suite "the work of a retry round").

On the worker tier the page holds the store handle and never the coordinator. The handle's
`subscribeSyncState(listener)` delivers the same state: once the store core answers, then after
each change, including the changes of a flush nobody asked for (the coordinator's own delayed
retry). A listener added while another is subscribed receives the latest state at once, and the
listeners of one handle share one subscription. `syncState()` reads it once, after the writes
posted before it. With `createMultiTabRuntime`, a follower tab's state comes from the leader's store
core, and a new leader sends its own: an unanswered write is held in the old leader's memory only,
so the new leader lists it as a write not confirmed yet, and sends it again. Delivery stops when the
listener is unsubscribed and when the store closes (`destroy`, `wipe`, another tab's wipe), and a
waiting `syncState()` then rejects (`client.sync-state.test.ts`).

`createStoreCore` answers these reads. A core of your own does it with `createSyncStateFeed` from
`@statebloom/local-first/internal`:

```ts
// Once `bootCoordinator` has returned `coordinator`:
const feed = createSyncStateFeed(coordinator, emit);
// In `handle(req)`:
if (req.kind === 'subscribeSyncState' || req.kind === 'unsubscribeSyncState') feed.handle(req);
// On `dispose` and `wipe`, before the engine closes:
feed.close();
```

- `rejectNotice` lists every write on `listRejects` (or a local store's `log.rejects`), in the
  application's words from `describe`; the `auditLabel` is not shown. Each has Retry and Discard
  buttons. For a refused write, Retry writes `reject.change` again through the application's
  `reapply`, then calls `acknowledgeReject`, so the change is never dropped before it is written
  again; Discard calls `acknowledgeReject`. For an unanswered write they call `retryUnanswered` and
  `discardUnanswered`. New rejects are announced politely, and focus moves to the next notice when
  one is resolved (`packages/ui/src/reject-notice.a11y.test.ts`, `reject-notice.browser.test.ts`).
- `syncStatus` is one line: empty when every write is saved, otherwise the number of writes being
  saved, offline with the writes waiting, a retry in progress, or the writes not sent after the
  retry cap. `syncStatusState` counts them from an intent log, `listRetrying` and `listRejects`, or
  from a sync state (`syncStatusState({ online, ...state })`). A change into or out of offline,
  retrying or not sent is announced politely (`packages/ui/src/sync-status.a11y.test.ts`). The
  application supplies `online`, since the package does not detect connectivity, and `durability`
  from `store.durability()`, so that the offline text does not promise more than the browser does.
- `examples/react-kernel-demo` uses both over `createLocalStore`: a forced reject is listed as
  "Marking 'Write the docs' as done was not saved.", and Retry makes the write pending again.

### When the user leaves with unsaved writes

A store on `memory://` ends with its page, so a write the server has not answered is lost when the tab
closes or reloads. While there is one, `createStore` has the browser ask the user first, through its
standard `beforeunload` dialog. No code of the application's is needed. A store that keeps its writes does
not ask. `warnBeforeUnload` in the options sets it either way.

- The dialog appears from the moment `emit` is called until the server has answered every write. Then the
  listener is removed, since it can keep a page out of the browser's back/forward cache
  (`unload-guard.browser.test.ts`, which closes and reloads a page in Chromium, Firefox and WebKit).
- The text is the browser's. A page cannot change it or leave without the user's choice.
- It is no guarantee. A browser asks only once the user has interacted with the page. It does not ask when
  it crashes or discards a tab in the background, and a mobile browser often closes a page without asking.
- It covers writes given to `emit`. Text the user is still typing is the application's to guard. So is a
  write the server refused or answered with a conflict: the server has answered it, and `rejectNotice` or
  your conflict view shows it.
- A navigation inside the page, by a router, unloads nothing and asks nothing. The store goes on sending.
- It costs one subscription to the sync state from the first write on, the one `subscribeSyncState`
  listeners share: a message from the worker each time the number of unanswered writes, the rejects or the
  retried writes change.

### Open limitations

- No automatic merge of concurrent edits; every stale write is surfaced to the application.
- Conflicts are per row; there is no per-field conflict.
- Schema changes discard and re-sync the local database. A client that is offline when its schema
  changes has nothing to read until it syncs again.
- The package does not detect connectivity. Without `bootCoordinator`'s `schema` option the
  application calls `upgradeSchema` itself before it boots.
- Writes are not guaranteed to be idempotent by the package; that depends on the server's handling of
  `intent_id`.
- No server is provided, so there is no reference implementation of the revision check in this
  package.
- A confirmed create whose row a snapshot omits is collected only when the feed sends
  `snapshot-end` and the snapshot started after the sink was created. Without the marker, or after
  a reload during the snapshot, it keeps showing until a `delete` for it arrives, its workspace is
  evicted or the store is wiped. A create the server confirmed just before the `reset` arrived but
  wrote after the snapshot was taken is collected at the marker and shows again when its row
  arrives.
- A `delete` that arrived while the create was unanswered is remembered in memory only: after a
  reload before the server's answer, the confirmed create keeps showing as above. Boot does not
  collect a confirmed create whose row the base table lacks, since that is also the state of a
  create whose row has not synced yet.

## Online-first hosts on `memory://`

An application that is online-first opens its engine on `memory://` (`openEngine({ dataDir:
'memory://' })`, or `createStore` with that `dataDir`). The engine starts empty on every open and
nothing outlives it, so the durable model of the sections above has nothing to act on. This section
says which parts do nothing there, what the host still has to provide, and what keeps working. It is
about the worker store (`createStore`, `bootCoordinator`); `createLocalStore` takes none of these
options (see "In-memory store"). Paths are relative to `src/`.

### What does nothing on an in-memory engine

Each of these compares or reads something an earlier session left behind. A fresh `memory://`
engine holds nothing from an earlier session, so each finds nothing to act on:

- **The owner and workspace stamps.** `claimStoreOwner` reads `owner_user_id` and `workspace_id` from
  `statebloom_meta` and, when there are none, writes the booting `userId` and `workspaceId`
  (`schema-loader.ts`). The engine is new, so there is no other owner or workspace: `StoreOwnerError`,
  `StoreWorkspaceError` and `takeOver` never apply.
- **The schema stamps and the stale-schema discard.** `discardStaleSchema` reads the stamped version
  and DDL hash through `readSchemaVersion`; with no stamp it discards nothing, and `bootSchema`
  then writes the stamps with `stampSchema` (`schema-loader.test.ts`, "leaves a fresh DB and a
  same-version DB untouched").
- **Downgrade refusal.** `SchemaDowngradeError` needs a stamped version higher than the booting
  schema's, and the stamp of a new engine is empty.
- **Rehydration.** `bootCoordinator` still calls `rehydrateLog`, which deletes the workspace's
  `superseded` and `abandoned` rows and reads the `queued`, `pending`, `confirmed` and `rejected`
  ones (`intent/store.ts`); on a new engine the `intents` table is empty, so the log starts empty. No
  `pending` write is returned to `queued`, no conflict or reject is restored, and the boot's
  `flush` sends nothing.
- **Quarantine.** Rows that fail the row contract are moved to `statebloom_intent_quarantine`
  during that rehydrate; an empty table has none, and `onBootReport` reports `quarantinedAtLoad: 0`.

All of these run in the one boot transaction (`bootSchema`) and the rehydrate that follows, on empty
tables. Leaving them on is safe, and the host needs no flag to switch them off: the stamps are
written once at boot and never mismatch. Keep them on, because the same code serves a host that
passes a non-empty engine, for example one opened with `loadDataDir` from a dump. A dump carries its
stamps, owner, workspace and intent log, and all of the above applies to it again.

### The minimum wiring

- **`userId`.** `createStore` and `bootCoordinator` require it (see "Users and sign-out"). Pass the
  signed-in user's id. It becomes the owner stamp of an engine that lives as long as the page, so it
  is the one value on this list with no effect other than being required. `wipeUser` does not reach a
  `memory://` store: call `wipe()` on sign-out if the application wants the engine closed and its data
  deleted.
- **A schema `version`.** `ClientSchema` is `{ entities, sql, version }`. Any number works, and the
  same
  number can ship with every build: a `memory://` engine never carries a stamp from a previous build
  to compare it with, so the version never needs bumping when the DDL changes. The loader stamps
  it next to the DDL hash all the same.
- **The tables that take writes.** Name them in the schema's `entities` (see "Your tables and the
  library's"). The library creates `intents` in the engine itself.
- **Eviction.** `evict(workspaceId)` defaults to `'teardown'`. On a `memory://` engine a teardown
  drops the coordinator's log in memory and keeps the durable rows, and there is no next boot to send
  them: unsent writes are lost with the engine (`intent/coordinator.test.ts`, "teardown drops the log
  in memory and keeps every durable row, unsent writes included"). Use `'teardown'` for a workspace
  switch or an application dispose. Pass `'revoked'` only for a confirmed access withdrawal: it also
  deletes the workspace's rows, its `intents` rows and the intent quarantine from the engine, which
  matters when the engine stays open afterwards. Tabs share a `memory://` engine only when they open
  the same workspace and share a store core through `createMultiTabRuntime`. A tab of another workspace
  gets an engine of its own, and syncs it itself. The leader skips a `'teardown'` while another
  tab is attached and always honours `'revoked'` (`multitab/leader.ts`). The `'revoked'` delete is a
  mistake on a workspace the user can still read, since it removes data other tabs are using.

### What still matters in memory

The in-memory log and the `intents` rows are written by the same code on every engine, so the write
path behaves as described in "Sync and conflict policy":

- **Supersede and rebase.** A later write replaces an earlier one only when it writes every key the
  earlier one wrote and the earlier one was never sent (`intent/machine.ts`, `supersededBy`). A write
  queued behind another to the same entity is rebased onto the earlier write's revision only when
  both expected the same revision and the ack proves the new one (`readAck` with
  `rebaseSiblings: true`). Both rules decide which writes reach the
  server, whether or not the log survives a reload.
- **Project and workspace eviction.** `revokeWorkspace` and `evictProject` delete
  rows and drop writes, quarantined ones included, in the engine and in the coordinator, so a
  revoked workspace or project stops showing in projections and none of its writes is sent
  (`evict.test.ts` and `revoke-workspace.test.ts` open their engines on `memory://`). Revocation applies to whatever the page can
  still read, and an in-memory engine holds that data until it closes.
- **The outbox does not block on one write.** A `submit` that throws returns its intent to `queued`
  and the flush goes on with other entities' writes; later writes to the same entity wait behind it
  (`intent/coordinator.test.ts`, "sends the other entity in the same flush and holds the later write
  to its own entity"). A write to another table waits only for the create of a parent that the
  schema's `entities` name (see "Your tables and the library's"). A write that fails three times in a
  flush in which the server accepted or refused another is listed by `listRejects` as `'unanswered'`
  until the user retries or discards it.
- **`emit` rejects with `EmitError`.** `emit` resolves once the store core has stored the write in
  the engine. Resolving does not mean the write survives a reload on `memory://`: it means the
  write is in the log and will be sent. It rejects with `EmitError` when the write was not stored
  (`failure` `'not-stored'`), when the store closed first (`'closed'`) or when the worker stopped
  answering (`'unresponsive'`). Emitting again is the application's choice (`client.emit.test.ts`).
  A change the browser cannot copy to the worker, one holding a function for example, is
  `'not-stored'` too, with the browser's error as `cause`: emit a plain object under the same id
  (`client.post-failure.test.ts`).

## What this package does _not_ do

No concrete projection, mutation adapter, or schema is baked in. `SYNC_TABLES`, the client DDL, and
every concrete projection (task-window, comments, risk-signals, …) are supplied by the consumer —
an application's own bindings live in the application. This package imports no app
code; `packages/local-first/src/index.guard.test.ts` enforces that mechanically.
