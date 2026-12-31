// The default store core over a real engine: what it answers, which queries it runs again, and what it
// derives from its map of tables.
import { PGlite } from '@electric-sql/pglite';
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import { expectStoreCore, scriptedSubmitPort } from '@statebloom/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryBuilder } from './client-db.js';
import { compileTables, type StoreTable, type StoreTables } from './core-tables.js';
import { openEngine, type PgliteEngine } from './engine.js';
import type { WritePathCoordinator } from './intent/coordinator.js';
import { CREATE_INTENTS_TABLE } from './intent/table.js';
import type { ServerResult } from './intent/machine.js';
import { optimisticEntity, type EntityOverlayDefinition } from './projection/entity-overlay.js';
import type {
  CoordinatorProjectionDefinition,
  ProjectionDefinition,
} from './projection/registry.js';
import { type StoreCore, type StoreEvent, type StoreRequest } from './protocol.js';
import { createStoreCore, type StoreCoreOptions } from './store-core.js';
import { flushAsync } from './test/wait.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const PROJECT = asProjectId('00000000-0000-4000-8000-0000000000a1');
const SCHEMA = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id integer PRIMARY KEY,
  workspace_id uuid NOT NULL,
  project_id uuid,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);

CREATE TABLE labels (
  id text PRIMARY KEY,
  name text NOT NULL,
  revision integer NOT NULL
);
`,
};

const notesOverlay: EntityOverlayDefinition<never> = {
  baseTable: 'notes',
  passthroughTypes: {},
  scopeColumns: [
    { name: 'workspace_id', pgType: 'uuid' },
    { name: 'project_id', pgType: 'uuid' },
  ],
};
const TABLES = {
  labels: { columns: ['name'], project: null, workspace: null },
  notes: {
    columns: ['title'],
    overlay: notesOverlay,
    project: { column: 'project_id' },
    workspace: 'workspace_id',
  },
} satisfies StoreTables;

interface Note {
  title: string;
}
interface Row {
  id: number | string;
  text: string;
}

const rowEq = (a: Row, b: Row): boolean => a.id === b.id && a.text === b.text;

/** `runs` counts each projection's queries. */
function projectionsCounting(runs: Record<string, number>) {
  const counted = (
    name: string,
    query: ProjectionDefinition<unknown, Row>['query'],
    tables?: ReadonlyArray<string>
  ): ProjectionDefinition<unknown, Row> => ({
    name,
    query(...args) {
      runs[name] = (runs[name] ?? 0) + 1;
      return query(...args);
    },
    rowEq,
    ...(tables && { tables }),
  });
  const notes = counted(
    'notes',
    async (engine, _params, window = { end: 100, start: 0 }) => {
      const { parameters, sql } = createQueryBuilder<object>()
        .selectFrom(optimisticEntity(createQueryBuilder<object>(), notesOverlay, ['title']).as('t'))
        .select(['t.id as id', 't.title as text'])
        .orderBy('t.id')
        .compile();
      const { rows } = await engine.query<Row>(sql, parameters);
      return {
        count: rows.length,
        rows: rows.slice(window.start, window.end),
        start: window.start,
      };
    },
    ['notes']
  );
  const read =
    (sql: string): ProjectionDefinition<unknown, Row>['query'] =>
    async (engine) => {
      const { rows } = await engine.query<Row>(sql);
      return { count: rows.length, rows, start: 0 };
    };
  const conflicts: CoordinatorProjectionDefinition<WritePathCoordinator<Note>, Row> = {
    kind: 'coordinator',
    name: 'conflicts',
    project(coordinator) {
      runs['conflicts'] = (runs['conflicts'] ?? 0) + 1;
      const rows = [
        ...coordinator
          .listConflicts()
          .map((it) => ({ id: it.intentId, text: it.serverValue.title })),
        ...coordinator
          .listRetrying()
          .map((it) => ({ id: it.intentId, text: `attempt ${it.attempt}` })),
      ];
      return { count: rows.length, rows, start: 0 };
    },
    rowEq,
    tables: ['notes'],
  };
  return [
    notes,
    counted('labels', read('SELECT id, name AS text FROM labels ORDER BY id'), ['labels']),
    counted('undeclared', read("SELECT 'all' AS id, count(*)::text AS text FROM labels")),
    conflicts,
  ];
}

const engines: PgliteEngine[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  // Closed already where the test disposed of its core.
  await Promise.allSettled(engines.splice(0).map((engine) => engine.close()));
});

function setup(more: Partial<StoreCoreOptions<Note, 'notes'>> = {}) {
  const events: StoreEvent[] = [];
  const runs: Record<string, number> = {};
  const verdicts: ServerResult<Note>[] = [];
  const due: Array<() => void> = [];
  const core = createStoreCore<Note, 'notes'>({
    async openEngine() {
      const engine = await openEngine();
      engines.push(engine);
      return engine;
    },
    projections: projectionsCounting(runs),
    schema: SCHEMA,
    scheduleRetry: (run) => due.push(run),
    submit: () => ({
      submit: () => {
        const verdict = verdicts.shift();
        return verdict === undefined ? new Promise(() => {}) : Promise.resolve(verdict);
      },
    }),
    tables: TABLES,
    ...more,
  })((event) => events.push(event));
  const ofKind = <Kind extends StoreEvent['kind']>(kind: Kind) =>
    events.filter((it): it is Extract<StoreEvent, { kind: Kind }> => it.kind === kind);
  return {
    core,
    due,
    events,
    ofKind,
    runs,
    /** The runs of each projection since the last call. */
    takeRuns: () => {
      const taken = { ...runs };
      for (const name of Object.keys(runs)) delete runs[name];
      return taken;
    },
    verdicts,
  };
}

const BOOT: StoreRequest = {
  kind: 'boot',
  requestId: 'boot',
  userId: 'user-a',
  workspaceId: WS,
};
const subscribe = (projection: string): StoreRequest => ({
  kind: 'subscribe',
  params: {},
  projection,
  requestId: `r-${projection}`,
  subscriptionId: projection,
});
const row = (id: number, title: string, revision = 1) => ({
  op: 'upsert' as const,
  row: { id, project_id: PROJECT, revision, title, workspace_id: WS },
});
const sync = (...changes: ReturnType<typeof row>[]): StoreRequest => ({
  changes,
  kind: 'sync',
  requestId: 'sync',
  table: 'notes',
});
const write = (
  id: string,
  entityId: string,
  title: string,
  expectedRevision = 1
): StoreRequest => ({
  kind: 'emit',
  requestId: `emit ${id}`,
  spec: {
    auditLabel: 'note.edit',
    change: expectedRevision === 0 ? { project_id: PROJECT, title, workspace_id: WS } : { title },
    entityId,
    entityTable: 'notes',
    op: expectedRevision === 0 ? 'create' : 'update',
    expectedRevision,
    id,
    createdAt: 1,
  },
});

/** Resolves once nothing the core was asked for is under way any more. */
async function settled({ core, events }: { core: StoreCore; events: StoreEvent[] }) {
  for (let last = -1; last !== events.length;) {
    last = events.length;
    // An engine's calls run in turn, so a read of its own comes after the ones under way. The subscriptions
    // are read in a task each.
    for (let i = 0; i < 5; i++) {
      await engines.at(-1)?.query('SELECT 1');
      await flushAsync();
    }
    await core.handle({ kind: 'inspect' });
    events.pop();
  }
}

async function booted(more: Partial<StoreCoreOptions<Note, 'notes'>> = {}) {
  const it = setup(more);
  await it.core.handle(BOOT);
  return it;
}

describe('createStoreCore', () => {
  it('keeps the rules of StoreCore, asked with requests of the protocol', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { spec } = write('00000000-0000-4000-8000-000000000001', '1', 'written', 0) as Extract<
      StoreRequest,
      { kind: 'emit' }
    >;
    const samples = {
      boot: { userId: 'user-a', workspaceId: WS },
      emit: spec,
      projection: { name: 'notes' },
      sync: { changes: [row(2, 'synced')], table: 'notes' },
    };
    const checked = (
      change: (
        event: StoreEvent,
        asked: StoreRequest['kind'] | undefined
      ) => StoreEvent | undefined,
      handles: (req: StoreRequest, handle: StoreCore['handle']) => Promise<void> = (req, handle) =>
        handle(req)
    ) => {
      const submit = scriptedSubmitPort<Note>();
      return expectStoreCore(
        (emit) => {
          const kinds = new Map<string | undefined, StoreRequest['kind']>();
          const core = createStoreCore<Note, 'notes'>({
            projections: projectionsCounting({}),
            schema: SCHEMA,
            submit: () => submit,
            tables: TABLES,
          })((event) => {
            const told = change(event, kinds.get(event.requestId));
            if (told !== undefined) emit(told);
          });
          return {
            handle(req) {
              const asked = req as StoreRequest;
              kinds.set(asked.requestId, asked.kind);
              return handles(asked, core.handle);
            },
          };
        },
        { ...samples, submit, timeoutMs: 200 }
      );
    };

    await checked((event) => event);
    // A core that names no request, and one that reads a subscription only when asked.
    await expect(
      checked((event) => {
        const { requestId: _dropped, ...unnamed } = event;
        return event.kind === 'emitted' ? (unnamed as StoreEvent) : event;
      })
    ).rejects.toThrow(/breaks these rules[^-]*- `emit` is answered with a `emitted` event[^-]*$/);
    await expect(
      checked((event) =>
        event.kind === 'delta' && event.requestId === undefined ? undefined : event
      )
    ).rejects.toThrow(
      /- an open subscription is told of a write\n- an open subscription is told of a synced batch$/
    );
    // One that `createOptimisticStore` would wait for without end.
    await expect(
      checked((event) => {
        if (event.kind !== 'delta') return event;
        const { writes: _unnamed, ...told } = event;
        return told;
      })
    ).rejects.toThrow(/handle:\n- a `delta` names in `writes` the write its window contains[^-]*$/);
    // One whose page cannot list the conflicts.
    await expect(
      checked((event) =>
        event.kind === 'syncState'
          ? { ...event, state: { ...event.state, conflicts: undefined as never } }
          : event
      )
    ).rejects.toThrow(/handle:\n- a `syncState` lists the `conflicts`[^-]*$/);
    // One that never answers a flush, and one that takes the credentials of anybody.
    await expect(
      checked((event, asked) =>
        asked === 'flush' && event.kind === 'answered' ? undefined : event
      )
    ).rejects.toThrow(
      /handle:\n- `flush` is answered with an `answered` event[^\n]*\n- a `flush` that sent a write is answered[^\n]*$/
    );
    // One that answers a flush and sends nothing, and one that serves nobody until the server has answered.
    await expect(
      checked(
        (event) => event,
        (req, handle) =>
          handle(req.kind === 'flush' ? { ...req, kind: 'unsubscribe', subscriptionId: '-' } : req)
      )
    ).rejects.toThrow(/handle:\n- a `flush` sends the writes the server has not answered$/);
    const flushed = Promise.withResolvers<void>();
    let flushes = 0;
    await expect(
      checked(
        (event, asked) => {
          if (asked === 'flush' && (flushes += 1) === 2) flushed.resolve();
          return event;
        },
        async (req, handle) => {
          if (req.kind === 'inspect') await flushed.promise;
          await handle(req);
        }
      )
    ).rejects.toThrow(/handle:\n- a read is answered while a `flush` waits for the server$/);
    await expect(
      checked((event, asked) =>
        asked === 'setAuth' && event.kind === 'error'
          ? { kind: 'answered', requestId: event.requestId ?? '' }
          : event
      )
    ).rejects.toThrow(
      /handle:\n- a `setAuth` for another user [^\n]*'store-owner'`\n- a `setAuth` for another workspace [^\n]*'store-workspace'`$/
    );
  });

  it('is held to the rule that two requests at once each get their own answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { spec } = write('00000000-0000-4000-8000-000000000001', '1', 'written', 0) as Extract<
      StoreRequest,
      { kind: 'emit' }
    >;
    const submit = scriptedSubmitPort<Note>();
    const answersTheLast = expectStoreCore(
      (emit) => {
        let last: string | undefined;
        const core = createStoreCore<Note, 'notes'>({
          projections: projectionsCounting({}),
          schema: SCHEMA,
          submit: () => submit,
          tables: TABLES,
        })((event) => {
          const isAnswer = event.requestId !== undefined && last !== undefined;
          emit(isAnswer ? ({ ...event, requestId: last } as StoreEvent) : event);
        });
        return {
          handle(req) {
            last = req.requestId;
            return core.handle(req as StoreRequest);
          },
        };
      },
      {
        boot: { userId: 'user-a', workspaceId: WS },
        emit: spec,
        projection: { name: 'notes' },
        submit,
        sync: { changes: [row(2, 'synced')], table: 'notes' },
        timeoutMs: 200,
      }
    );
    await expect(answersTheLast).rejects.toThrow(
      /handle:\n- a write asked for while a `sync` is handled, and the `sync`, are each answered\n- a `flush` that sent a write is answered [^\n]*$/
    );
  });

  it('answers every kind of request under its id', async () => {
    const it = await booted();
    const id = 'i1';
    // Typed by the protocol: a new kind needs an entry.
    const requests: {
      [Kind in Exclude<StoreRequest['kind'], 'boot'>]: Omit<
        Extract<StoreRequest, { kind: Kind }>,
        'kind' | 'requestId'
      >;
    } = {
      acknowledgeReject: { intentId: id },
      discardUnanswered: { intentId: id },
      emit: { spec: (write(id, '1', 'mine', 0) as Extract<StoreRequest, { kind: 'emit' }>).spec },
      revokeWorkspace: { scope: { workspaceId: WS } },
      revokeProject: { scope: { projectId: PROJECT } },
      flush: {},
      inspect: {},
      ping: {},
      clearConflict: { intentId: id },
      retryUnanswered: { intentId: id },
      setAuth: { apiBaseUrl: '/api', token: null, userId: 'user-a', workspaceId: WS },
      setWindow: { end: 1, start: 0, subscriptionId: 'notes' },
      subscribe: { params: {}, projection: 'notes', subscriptionId: 'notes' },
      subscribeSyncState: { subscriptionId: 'state' },
      sync: { changes: [row(2, 'two')], table: 'notes' },
      unsubscribe: { subscriptionId: 'notes' },
      unsubscribeSyncState: { subscriptionId: 'state' },
      dispose: {}, // last: the store is closed after it
    };
    it.verdicts.push({ rebaseSiblings: true, serverRevision: 1, kind: 'ack' });
    for (const [kind, fields] of Object.entries(requests)) {
      await it.core.handle({ ...fields, kind, requestId: kind } as StoreRequest);
      await vi.waitFor(() =>
        expect(it.events.filter((e) => e.requestId === kind).map((e) => [kind, e.kind])).toEqual([
          [kind, expect.not.stringMatching('error')],
        ])
      );
    }
    await expect(it.core.handle({ kind: 'inspect' })).rejects.toThrow('not open');
  });

  it('runs only the queries that read a table a sync or a write changed', async () => {
    const it = await booted();
    for (const name of ['notes', 'labels', 'undeclared', 'conflicts']) {
      await it.core.handle(subscribe(name));
    }
    expect(it.takeRuns()).toEqual({ conflicts: 1, labels: 1, notes: 1, undeclared: 1 });

    await it.core.handle(sync(row(1, 'one')));
    await settled(it);
    expect(it.takeRuns()).toEqual({ conflicts: 1, notes: 1, undeclared: 1 });

    await it.core.handle({
      changes: [{ op: 'upsert', row: { id: 'l1', name: 'urgent', revision: 1 } }],
      kind: 'sync',
      table: 'labels',
    });
    await settled(it);
    expect(it.takeRuns()).toEqual({ labels: 1, undeclared: 1 });

    await it.core.handle(write('i1', '1', 'edited'));
    await settled(it);
    const afterWrite = it.takeRuns();
    expect(afterWrite).toMatchObject({ notes: 1, undeclared: 1 });
    expect(afterWrite).not.toHaveProperty('labels');

    await it.core.handle({ kind: 'unsubscribe', subscriptionId: 'notes' });
    await it.core.handle(sync(row(1, 'two', 2)));
    await settled(it);
    expect(it.takeRuns()).not.toHaveProperty('notes');
    await it.core.dispose();
  });

  it('reads a subscription once for all the changes made while its query runs', async () => {
    let gate = Promise.resolve();
    let runs = 0;
    const [notes] = projectionsCounting({}) as [ProjectionDefinition<unknown, Row>];
    const it = await booted({
      projections: [
        {
          ...notes,
          async query(engine, params, window) {
            runs += 1;
            await gate;
            return notes.query(engine, params, window);
          },
        },
      ],
    });
    await it.core.handle(subscribe('notes'));
    runs = 0;
    const { promise, resolve } = Promise.withResolvers<void>();
    gate = promise;
    for (let id = 1; id <= 6; id++) await it.core.handle(sync(row(id, `note ${id}`)));
    expect(runs).toBe(1);
    resolve();
    await settled(it);
    expect(runs).toBe(2);
    expect(it.ofKind('delta').at(-1)?.delta).toMatchObject({ result: { count: 6 } });
    await it.core.dispose();
  });

  it('handles a request that arrives while several subscriptions are read again after one query', async () => {
    const LISTS = 20;
    let queries = 0;
    let arrive = (): void => {};
    const it = await booted({
      projections: Array.from({ length: LISTS }, (_, n) => ({
        name: `list ${n}`,
        async query() {
          queries += 1; // and it never leaves the microtask queue, as an engine in memory
          if (queries === LISTS + 1) arrive();
          return { count: queries, rows: [], start: 0 };
        },
        rowEq,
        tables: ['notes'],
      })),
    });
    for (let n = 0; n < LISTS; n += 1) await it.core.handle(subscribe(`list ${n}`));
    it.events.length = 0;
    arrive = () => void setImmediate(() => void it.core.handle({ kind: 'inspect' }));
    await it.core.handle(sync(row(2, 'two')));
    await vi.waitFor(() => expect(it.ofKind('delta')).toHaveLength(LISTS));
    expect(it.events.at(-1)?.kind).toBe('delta');
    expect(it.ofKind('inspection')).toHaveLength(1); // so it came between two of them
    await it.core.dispose();
  });

  it('shows a write as queued again in a coordinator projection once its submit has failed', async () => {
    const writes: CoordinatorProjectionDefinition<WritePathCoordinator<Note>, Row> = {
      kind: 'coordinator',
      name: 'writes',
      project(coordinator) {
        const rows = coordinator.snapshot().intents.map(({ id, status }) => ({ id, text: status }));
        return { count: rows.length, rows, start: 0 };
      },
      rowEq,
      tables: ['notes'],
    };
    const sent = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<never>();
    const it = await booted({
      projections: [writes],
      submit: () => ({
        submit() {
          sent.resolve();
          return answer.promise;
        },
      }),
    });
    const shown = () =>
      it
        .ofKind('delta')
        .flatMap(({ delta }) => {
          if (delta?.kind === 'reset') return delta.result.rows as Row[];
          return delta?.kind === 'patch' ? delta.changes.map((change) => change.row as Row) : [];
        })
        .map(({ text }) => text);
    await it.core.handle(subscribe('writes'));
    await it.core.handle(write('i1', '1', 'mine', 0));
    await settled(it);
    await it.core.handle({ kind: 'flush', requestId: 'flush' });
    await sent.promise;
    await settled(it);
    expect(shown()).toEqual(['queued', 'pending']);

    answer.reject(new Error('offline'));
    await vi.waitFor(() => expect(it.ofKind('answered')).toHaveLength(1));
    await settled(it);
    expect(shown()).toEqual(['queued', 'pending', 'queued']);
    await it.core.dispose();
  });

  it('tells an open subscription of an answer, a conflict and a delayed retry without a request', async () => {
    const it = await booted();
    await it.core.handle(sync(row(1, 'one'), row(2, 'two')));
    await it.core.handle(subscribe('notes'));
    await it.core.handle(subscribe('conflicts'));
    await it.core.handle(write('i1', '1', 'mine'));
    await it.core.handle(write('i2', '2', 'also mine'));
    await settled(it);
    it.events.length = 0;

    it.verdicts.push(
      { serverRevision: 5, serverValue: { title: 'theirs' }, kind: 'conflict' },
      { retryAfterMs: 10, kind: 'retry' }
    );
    await it.core.handle({ kind: 'flush', requestId: 'flush' });
    await vi.waitFor(() => expect(it.ofKind('answered')).toHaveLength(1));
    await settled(it);
    const windows = (id: string) =>
      it.ofKind('delta').flatMap((e) => (e.subscriptionId === id && e.delta ? [e.delta] : []));
    // The write the server refused stops showing; the retried one still does.
    expect(windows('notes')).toEqual([
      { changes: [{ pos: 0, row: { id: 1, text: 'one' } }], count: 2, kind: 'patch' },
    ]);
    expect(windows('conflicts').at(-1)).toMatchObject({
      result: {
        rows: [
          { id: 'i1', text: 'theirs' },
          { id: 'i2', text: 'attempt 1' },
        ],
      },
    });

    it.events.length = 0;
    it.verdicts.push({ kind: 'reject' });
    it.due.shift()?.(); // the coordinator's own timer
    await vi.waitFor(() =>
      expect(windows('notes')).toEqual([
        { changes: [{ pos: 1, row: { id: 2, text: 'two' } }], count: 2, kind: 'patch' },
      ])
    );
    await settled(it);
    expect(windows('conflicts').at(-1)).toMatchObject({
      result: { rows: [{ id: 'i1', text: 'theirs' }] },
    });
    await it.core.dispose();
  });

  it('names in a delta the writes it contains, also when the window is the same', async () => {
    const it = await booted();
    await it.core.handle(sync(row(1, 'one')));
    await it.core.handle(subscribe('notes'));
    await it.core.handle(subscribe('labels'));
    it.events.length = 0;

    await it.core.handle(write('i1', '1', 'edited'));
    await settled(it);
    expect(it.ofKind('delta')).toEqual([
      {
        delta: { changes: [{ pos: 0, row: { id: 1, text: 'edited' } }], count: 1, kind: 'patch' },
        kind: 'delta',
        subscriptionId: 'notes',
        writes: ['i1'],
      },
    ]);

    it.events.length = 0;
    await it.core.handle(write('i2', '1', 'edited'));
    await settled(it);
    // The same write again.
    await it.core.handle(write('i2', '1', 'edited'));
    await settled(it);
    const mark = { kind: 'delta', subscriptionId: 'notes', writes: ['i2'] };
    expect(it.ofKind('delta')).toEqual([mark, mark]);
    await it.core.dispose();
  });

  it('names a write whose read failed at `rowEq` in the next delta', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const [notes] = projectionsCounting({}) as [ProjectionDefinition<unknown, Row>];
    let isBroken = false;
    const it = await booted({
      projections: [
        {
          ...notes,
          rowEq(a: Row, b: Row) {
            if (isBroken) throw new Error('a mistake');
            return rowEq(a, b);
          },
        },
      ],
    });
    await it.core.handle(sync(row(1, 'one')));
    await it.core.handle(subscribe('notes'));
    it.events.length = 0;
    isBroken = true;
    await it.core.handle(write('i1', '1', 'edited'));
    await settled(it);
    expect(it.ofKind('delta')).toEqual([]);
    isBroken = false;
    await it.core.handle(sync(row(2, 'two')));
    await settled(it);
    expect(it.ofKind('delta')).toMatchObject([{ delta: { result: { count: 2 } }, writes: ['i1'] }]);
    await it.core.dispose();
  });

  it('refuses a projection the page could go on applying writes to', async () => {
    const [notes] = projectionsCounting({});
    const optimistic = (table: string, tables: string[]) => ({
      ...(notes as ProjectionDefinition<unknown, Row>),
      optimistic: { apply: (it: Row) => it, key: (it: Row) => it.id, table },
      tables,
    });
    // `labels` takes no writes, and the second one is not read again after a write to `notes`.
    for (const projection of [optimistic('labels', ['labels']), optimistic('notes', ['labels'])]) {
      const it = setup({ projections: [projection] });
      await expect(it.core.handle(BOOT)).rejects.toThrow(/notes is optimistic about writes to/);
    }
    const it = setup({ projections: [optimistic('notes', ['notes'])] });
    await it.core.handle(BOOT);
    await it.core.dispose();
  });

  it('answers a window with its rows, and with `answered` when it is the one already shown', async () => {
    const it = await booted();
    await it.core.handle(sync(row(1, 'one'), row(2, 'two'), row(3, 'three')));
    await it.core.handle(subscribe('notes'));
    it.events.length = 0;
    const window = { end: 3, kind: 'setWindow', start: 1, subscriptionId: 'notes' } as const;
    await it.core.handle({ ...window, requestId: 'w1' });
    await it.core.handle({ ...window, requestId: 'w2' });
    expect(it.events).toEqual([
      {
        delta: {
          result: {
            count: 3,
            rows: [
              { id: 2, text: 'two' },
              { id: 3, text: 'three' },
            ],
            start: 1,
          },
          kind: 'reset',
        },
        kind: 'delta',
        requestId: 'w1',
        subscriptionId: 'notes',
      },
      { kind: 'answered', requestId: 'w2' },
    ]);
    await it.core.dispose();
  });

  it('runs the query again for a window whose query failed', async () => {
    const it = await booted();
    await it.core.handle(sync(row(1, 'one'), row(2, 'two'), row(3, 'three')));
    await it.core.handle(subscribe('notes'));
    it.events.length = 0;
    const [engine] = engines;
    vi.spyOn(engine!, 'query').mockRejectedValueOnce(new Error('once'));
    const window = { end: 3, kind: 'setWindow', start: 1, subscriptionId: 'notes' } as const;
    await expect(it.core.handle({ ...window, requestId: 'w1' })).rejects.toThrow('once');
    await it.core.handle({ ...window, requestId: 'w2' });
    await it.core.handle({ ...window, requestId: 'w3' });
    expect(it.events).toMatchObject([
      {
        delta: { result: { rows: [{ text: 'two' }, { text: 'three' }], start: 1 }, kind: 'reset' },
        kind: 'delta',
        requestId: 'w2',
      },
      { kind: 'answered', requestId: 'w3' },
    ]);
    await it.core.dispose();
  });

  it('gives a window whose query failed at the next change too', async () => {
    const it = await booted();
    await it.core.handle(sync(row(1, 'one'), row(2, 'two'), row(3, 'three')));
    await it.core.handle(subscribe('notes'));
    it.events.length = 0;
    const [engine] = engines;
    vi.spyOn(engine!, 'query').mockRejectedValueOnce(new Error('once'));
    const window = { end: 3, kind: 'setWindow', start: 1, subscriptionId: 'notes' } as const;
    await expect(it.core.handle(window)).rejects.toThrow('once');
    await it.core.handle(sync(row(2, 'edited', 2)));
    await settled(it);
    expect(it.ofKind('delta')).toMatchObject([
      { delta: { result: { rows: [{ text: 'edited' }, { text: 'three' }] }, kind: 'reset' } },
    ]);
    await it.core.dispose();
  });

  it('hands over a confirmed write of a table with integer ids once its row is synced', async () => {
    const it = await booted();
    await it.core.handle(subscribe('notes'));
    await it.core.handle(write('i1', '7', 'created', 0));
    it.verdicts.push({ rebaseSiblings: true, serverRevision: 1, kind: 'ack' });
    await it.core.handle({ kind: 'flush', requestId: 'flush' });
    await vi.waitFor(() => expect(it.ofKind('answered')).toHaveLength(1));
    await it.core.handle(sync(row(7, 'created')));
    await it.core.handle({ kind: 'inspect' });
    expect(it.ofKind('inspection').at(-1)?.snapshot.intents).toEqual([]);
    await it.core.dispose();
  });

  it('deletes by its table map: a project, then the workspace', async () => {
    const it = await booted();
    const other = { ...row(2, 'kept'), row: { ...row(2, 'kept').row, project_id: null } };
    await it.core.handle({ changes: [row(1, 'gone'), other], kind: 'sync', table: 'notes' });
    await it.core.handle({
      changes: [{ op: 'upsert', row: { id: 'l1', name: 'urgent', revision: 1 } }],
      kind: 'sync',
      table: 'labels',
    });
    const stored = async () => {
      const [engine] = engines;
      const notes = await engine?.query<Row>('SELECT title AS text FROM notes ORDER BY id');
      const labels = await engine?.query<Row>('SELECT name AS text FROM labels');
      return [notes, labels].map((it) => it?.rows.map((found) => found.text));
    };
    await it.core.handle({
      kind: 'revokeProject',
      requestId: 'project',
      scope: { projectId: PROJECT },
    });
    expect(await stored()).toEqual([['kept'], ['urgent']]);
    await it.core.handle({
      kind: 'revokeWorkspace',
      requestId: 'workspace',
      scope: { workspaceId: WS },
    });
    expect(await stored()).toEqual([[], ['urgent']]);
    expect(it.ofKind('answered').map((e) => e.requestId)).toEqual(['project', 'workspace']);
    await it.core.dispose();
  });

  it('sends no row of a revoked project after its revocation was answered, from a query under way', async () => {
    const started = Promise.withResolvers<void>();
    const parked = Promise.withResolvers<void>();
    let isSlow = false;
    const slow: ProjectionDefinition<unknown, Row> = {
      name: 'slow',
      async query(engine) {
        const { rows } = await engine.query<Row>('SELECT id, title AS text FROM notes ORDER BY id');
        if (isSlow) {
          isSlow = false;
          started.resolve();
          await parked.promise; // as a projection that counts the rows in a second query
        }
        return { count: rows.length, rows, start: 0 };
      },
      rowEq,
      tables: ['notes'],
    };
    const it = await booted({ projections: [slow] });
    await it.core.handle(subscribe('slow'));
    isSlow = true;
    await it.core.handle(sync(row(1, 'secret')));
    await started.promise;
    const revoked = it.core.handle({
      kind: 'revokeProject',
      requestId: 'revoke',
      scope: { projectId: PROJECT },
    });
    parked.resolve();
    await revoked;
    const answer = it.events.findIndex(
      (e) => e.kind === 'answered' && e.requestId === 'revokeWorkspace'
    );
    const [before, after] = [it.events.slice(0, answer), it.events.slice(answer)];
    // The page has the window without the row before it has the answer.
    expect(before.findLast((e) => e.kind === 'delta')).toMatchObject({
      delta: { result: { rows: [] }, kind: 'reset' },
    });
    await settled(it);
    expect(JSON.stringify([after, it.events.slice(answer)])).not.toContain('secret');
    await it.core.dispose();
  });

  it('gives the submit port the credentials of its user and workspace, and refuses those of another', async () => {
    const auths: unknown[] = [];
    const it = await booted({
      submit: (session) => ({
        submit: async () => {
          auths.push(session.auth()?.token);
          throw new Error('offline');
        },
      }),
    });
    const auth = { apiBaseUrl: '/api', kind: 'setAuth', workspaceId: WS } as const;
    await it.core.handle({ ...auth, requestId: 'own', token: 'own', userId: 'user-a' });
    await it.core.handle({ ...auth, requestId: 'other', token: 'other', userId: 'user-b' });
    await it.core.handle({
      ...auth,
      requestId: 'elsewhere',
      token: 'elsewhere',
      userId: 'user-a',
      workspaceId: '22222222-2222-4222-8222-222222222222',
    });
    expect(it.events.slice(-3)).toMatchObject([
      { kind: 'answered', requestId: 'own' },
      { context: { failure: 'store-owner' }, kind: 'error', requestId: 'other' },
      { context: { failure: 'store-workspace' }, kind: 'error', requestId: 'elsewhere' },
    ]);
    await it.core.handle(write('i1', '1', 'mine', 0));
    await it.core.handle({ kind: 'flush' });
    await vi.waitFor(() => expect(auths).toEqual(['own']));

    const respelled = WS.replaceAll('-', '').toUpperCase();
    await it.core.handle({ ...auth, token: 'renewed', userId: 'user-a', workspaceId: respelled });
    await it.core.handle({ kind: 'flush' });
    await vi.waitFor(() => expect(auths).toEqual(['own', 'renewed']));
    await it.core.dispose();
  });

  it('serves the next request while a flush waits for the server', async () => {
    const it = await booted(); // no verdict: the server never answers
    await it.core.handle(write('i1', '1', 'mine', 0));
    await it.core.handle({ kind: 'flush', requestId: 'flush' });
    await it.core.handle(write('i2', '2', 'mine too', 0));
    expect(it.events.slice(-1)).toEqual([
      { intentId: 'i2', kind: 'emitted', requestId: 'emit i2' },
    ]);
    await it.core.handle({ kind: 'dispose' });
    expect(it.events.at(-1)).toEqual({ kind: 'closed' });
  });

  it('reports a subscription it could not read again, and reads it at the next change', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let isBroken = false;
    const [notes] = projectionsCounting({});
    const it = await booted({
      projections: [
        {
          ...(notes as ProjectionDefinition<unknown, Row>),
          async query(engine, params, window) {
            if (isBroken) throw new Error('secret title');
            return (notes as ProjectionDefinition<unknown, Row>).query(engine, params, window);
          },
        },
      ],
    });
    await it.core.handle(subscribe('notes'));
    isBroken = true;
    it.events.length = 0;
    await it.core.handle(write('i1', '1', 'mine', 0));
    await settled(it);
    expect(it.ofKind('error')).toEqual([
      {
        // Without a `requestId`: it answers no request.
        context: { failure: 'projection', projection: 'notes' },
        kind: 'error',
        message: '[store] an open subscription could not be read again',
      },
    ]);
    expect(errors).toHaveBeenCalled();
    isBroken = false;
    await it.core.handle(sync(row(2, 'two')));
    await settled(it);
    expect(it.ofKind('delta')).toMatchObject([{ delta: { result: { count: 2 } }, writes: ['i1'] }]);
    await it.core.dispose();
  });

  it('closes the engine on a dispose, and rejects what is asked after it', async () => {
    const it = await booted();
    await it.core.handle({ kind: 'dispose', requestId: 'a' });
    expect(it.events.at(-1)).toEqual({ kind: 'closed', requestId: 'a' });
    await expect(engines[0]?.query('SELECT 1')).rejects.toThrow('closed');
    await expect(it.core.handle({ kind: 'inspect' })).rejects.toThrow('not open');
  });

  it('records the spans of the requests, the store and the submits, and a delta joins its write', async () => {
    let id = 0;
    const it = await booted({ trace: { enabled: true, newId: () => `s${(id += 1)}` } });
    await it.core.handle(subscribe('notes'));
    it.events.length = 0;
    await it.core.handle(write('i1', '1', 'mine', 0));
    await settled(it);
    const [delta] = it.ofKind('delta');
    const [emitted] = it.ofKind('emitted');
    expect(emitted?.trace).toBeDefined();
    expect(delta?.trace).toBe(emitted?.trace);
    await it.core.handle({ kind: 'inspect' });
    const { subscriptions, traces } = it.ofKind('inspection')[0]!.snapshot;
    expect(traces.map((span) => `${span.boundary}/${span.op}`)).toEqual(
      expect.arrayContaining(['worker/boot', 'worker/emit', 'intent/persist'])
    );
    expect(subscriptions).toMatchObject([{ count: 1, projection: 'notes' }]);
    await it.core.dispose();
  });
});

describe('an engine that openEngine took from a dump', () => {
  const intent = `INSERT INTO statebloom_intents VALUES
    ('w1', 'notes', '1', '${WS}', 'update', '{"title":"left"}', 1, 'note.edit', 'queued', NULL, NULL, 1);`;
  const synced = `INSERT INTO notes (id, workspace_id, title, revision) VALUES (1, '${WS}', 'synced', 1);`;

  /** A store over the dump of a database with the tables of `sql` and what `rows` inserts. */
  async function restored(rows: string, sql = SCHEMA.sql, schema = SCHEMA) {
    const db = await PGlite.create();
    await db.exec(CREATE_INTENTS_TABLE + sql + rows);
    const loadDataDir = await db.dumpDataDir('none');
    await db.close();
    const engine = await openEngine({ loadDataDir });
    engines.push(engine);
    // The core closes the engine of a boot that fails, and the test reads it afterwards.
    const openIt = async () => ({ ...engine, close: async () => {} });
    return { ...setup({ openEngine: openIt, schema }), engine };
  }

  it('boots with its rows, which a sync replaces', async () => {
    const { core, ofKind } = await restored(synced);
    await core.handle(BOOT);
    await core.handle(subscribe('notes'));
    expect(ofKind('delta').at(-1)?.delta).toMatchObject({
      result: { rows: [{ id: 1, text: 'synced' }] },
    });
    await core.handle(sync(row(1, 'newer', 2)));
    expect(ofKind('synced')).toEqual([{ kind: 'synced', requestId: 'sync' }]);
  });

  it('fails the boot for a write in its log, and leaves the write there', async () => {
    const { core, engine, ofKind } = await restored(synced + intent);
    await expect(core.handle(BOOT)).rejects.toMatchObject({
      failure: 'client-schema',
      message: expect.stringContaining('writes in statebloom_intents'),
    });
    expect(ofKind('ready')).toEqual([]);
    expect((await engine.query('SELECT id FROM statebloom_intents')).rows).toEqual([{ id: 'w1' }]);
  });

  it.each([
    ['that the map names', 'title text NOT NULL,', '', 'title'],
    [
      'that only the schema has',
      'title text',
      'pinned boolean DEFAULT false, title text',
      'pinned',
    ],
  ])('fails the boot for a table without a column %s', async (_name, from, to, missing) => {
    const other = { ...SCHEMA, sql: SCHEMA.sql.replace(from, to) };
    const [older, newer] = to === '' ? [other, SCHEMA] : [SCHEMA, other];
    const { core, engine } = await restored('', older.sql, newer);
    await expect(core.handle(BOOT)).rejects.toMatchObject({
      failure: 'client-schema',
      message: expect.stringContaining(`lack notes.${missing},`),
    });
    const { rows } = await engine.query(
      "SELECT FROM pg_namespace WHERE nspname LIKE 'statebloom%'"
    );
    expect(rows).toEqual([]);
  });
});

describe('an address used as an id', () => {
  const EMAIL = ['ada', 'example.com'].join('@');
  const PEOPLE = {
    entities: { people: 'id' },
    sql: `CREATE TABLE people (
  id text PRIMARY KEY,
  title text,
  revision integer NOT NULL
);
`,
  };

  /** What `inspect` answers after a refused write and one whose submit throws the address. */
  async function inspected(more: { showRawIds?: true }) {
    const events: StoreEvent[] = [];
    const answers = [
      () => ({ kind: 'conflict', serverRevision: 2, serverValue: { title: EMAIL } }) as const,
      () => {
        const error = Object.assign(new Error(EMAIL), { code: EMAIL, kind: EMAIL, name: EMAIL });
        throw error;
      },
    ];
    const core = createStoreCore<Note, 'people'>({
      projections: [
        {
          name: 'people',
          query: async () => ({ count: 0, rows: [], start: 0 }),
          rowEq: () => true,
        },
      ],
      schema: PEOPLE,
      scheduleRetry: () => {},
      submit: () => ({
        submit: async () => (answers.shift() ?? (() => new Promise<never>(() => {})))(),
      }),
      tables: { people: { columns: ['title'], project: null, workspace: null } },
      trace: { enabled: true },
      ...more,
    })((event) => events.push(event));
    await core.handle(BOOT);
    await core.handle({
      kind: 'subscribe',
      params: { [EMAIL]: EMAIL, owner: EMAIL },
      projection: 'people',
      subscriptionId: EMAIL,
    });
    const spec = {
      auditLabel: 'person.edit',
      change: { title: EMAIL },
      entityTable: 'people',
      op: 'update' as const,
      expectedRevision: 1,
      createdAt: 1,
    };
    await core.handle({ kind: 'emit', spec: { ...spec, entityId: EMAIL, id: 'i1' } });
    await core.handle({ kind: 'emit', spec: { ...spec, entityId: `2-${EMAIL}`, id: EMAIL } });
    await core.handle({ kind: 'flush', requestId: 'flush' });
    await vi.waitFor(() =>
      expect(events.some((it) => it.kind === 'answered' && it.requestId === 'flush')).toBe(true)
    );
    await core.handle({ kind: 'inspect' });
    const last = events.at(-1);
    await core.dispose();
    if (last?.kind !== 'inspection') throw new Error('no inspection');
    return last.snapshot;
  }

  it('reaches neither the snapshot nor a trace', async () => {
    const snapshot = await inspected({});
    expect(snapshot.intents).toHaveLength(2);
    expect(snapshot.conflicts).toMatchObject([{ entityId: snapshot.intents[0]?.entityId }]);
    expect(snapshot.subscriptions).toMatchObject([{ projection: 'people' }]);
    const failed = snapshot.traces.flatMap((it) => (it.ok ? [] : [it.error]));
    expect(failed).toEqual([{ kind: 'query', message: 'Error' }]);
    expect(JSON.stringify(snapshot)).not.toContain(EMAIL);
  });

  it('shows in the ids alone with the development switch', async () => {
    const { conflicts, intents, subscriptions, traces } = await inspected({ showRawIds: true });
    expect(intents[0]).toMatchObject({ auditLabel: 'person.edit', entityId: EMAIL, id: 'i1' });
    expect(conflicts[0]?.entityId).toBe(EMAIL);
    expect(subscriptions[0]?.subscriptionId).toBe(EMAIL);
    const rest = [intents.map((it) => it.change), subscriptions.map((it) => it.params), traces];
    expect(JSON.stringify(rest)).not.toContain(EMAIL);
  });
});

describe('the table map of a store core', () => {
  const schema = {
    entities: { projects: 'id', tasks: 'key' },
    sql: ['projects', 'tasks', 'comments', 'links']
      .map((name) => `CREATE TABLE ${name} (id text PRIMARY KEY);`)
      .join('\n\n'),
  };
  const tables: StoreTables = {
    comments: {
      columns: ['body'],
      project: { column: 'task_key', through: 'tasks' },
      workspace: 'workspace_id',
    },
    links: {
      columns: [],
      idColumn: 'link_id',
      project: { columns: ['from_key', 'to_key'], through: 'tasks' },
      workspace: null,
    },
    projects: { columns: ['name'], project: 'self', workspace: 'workspace_id' },
    tasks: {
      columns: ['title', 'key'],
      overlay: {
        baseTable: 'tasks',
        deletedColumn: { name: 'gone_at', pgType: 'timestamptz' },
        idColumn: 'key',
        instantColumns: ['due_at'],
        passthroughTypes: { rank: 'integer' },
        revisionColumn: 'version',
        scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' }],
        textColumns: ['day'],
      },
      project: { column: 'project_id' },
      workspace: 'workspace_id',
    },
  };

  it('gives the sinks, the coordinator and the revocations the same columns', () => {
    const pivot = { idColumn: 'key', projectColumn: 'project_id', table: 'tasks' };
    expect(compileTables(schema, tables)).toEqual({
      entities: [
        { idColumn: 'id', baseTable: 'projects', revisionColumn: 'revision' },
        { idColumn: 'key', baseTable: 'tasks', revisionColumn: 'version' },
      ],
      projectTables: {
        comments: { column: 'task_key', idColumn: null, kind: 'via-pivot', pivot },
        links: {
          columns: ['from_key', 'to_key'],
          idColumn: null,
          kind: 'pivot-endpoints',
          pivot,
        },
        projects: { idColumn: 'id', kind: 'self' },
        tasks: { column: 'project_id', idColumn: 'key', kind: 'direct' },
      },
      scopedTables: {
        comments: 'workspace_id',
        links: null,
        projects: 'workspace_id',
        tasks: 'workspace_id',
      },
      sink: [
        {
          columns: ['body', 'workspace_id', 'task_key'],
          idColumn: 'id',
          revisionColumn: 'revision',
          table: 'comments',
        },
        {
          columns: ['from_key', 'to_key'],
          idColumn: 'link_id',
          revisionColumn: 'revision',
          table: 'links',
        },
        {
          columns: ['name', 'workspace_id'],
          idColumn: 'id',
          revisionColumn: 'revision',
          table: 'projects',
        },
        {
          columns: ['title', 'workspace_id', 'project_id', 'gone_at', 'day', 'due_at', 'rank'],
          idColumn: 'key',
          revisionColumn: 'version',
          table: 'tasks',
        },
      ],
    });
  });

  const { links: _links, ...withoutLinks } = tables;
  const tasks = tables['tasks']!;
  it.each<[string, StoreTables, RegExp]>([
    ['a table it leaves out', withoutLinks, /do not list links/],
    ['a table the schema lacks', { ...tables, note: tasks }, /list note, which/],
    ['another id column', { ...tables, tasks: { ...tasks, idColumn: 'id' } }, /tasks .* id column/],
    [
      'the overlay of another table',
      { ...tables, projects: { ...tasks, project: 'self' } },
      /overlay of the table projects names another one, tasks/,
    ],
    [
      'a pivot without a project column',
      {
        ...tables,
        links: { ...tasks, overlay: {} as never, project: { column: 'a', through: 'projects' } },
      },
      /projects, whose own rule|overlay of the table/,
    ],
  ])('refuses %s', (_name, wrong, message) => {
    expect(() => compileTables(schema, wrong)).toThrow(message);
  });

  it('fails the boot, as does a projection over a table the schema lacks', async () => {
    const { labels: _labels, ...incomplete } = TABLES;
    await expect(setup({ tables: incomplete }).core.handle(BOOT)).rejects.toMatchObject({
      failure: 'client-schema',
    });
    const typo: ProjectionDefinition<unknown, Row> = {
      name: 'typo',
      query: () => Promise.reject(new Error('not run')),
      rowEq,
      tables: ['note'],
    };
    await expect(setup({ projections: [typo] }).core.handle(BOOT)).rejects.toThrow(
      'the projection typo reads note'
    );
    expect(engines).toEqual([]);
  });

  /** `SCHEMA` with `from` of its sql replaced by `to`, and `TABLES` with `entry` in that of its notes. */
  const altered = (from: string, to: string, entry: Partial<StoreTables[string]> = {}) => ({
    schema: { ...SCHEMA, sql: SCHEMA.sql.replace(from, to) },
    tables: { ...TABLES, notes: { ...TABLES.notes, ...entry } },
  });

  /** `SCHEMA` and `TABLES` with one more table, whose rows belong to the project of a note. */
  const withDependents = (table: string, columns: string, project: StoreTable['project']) => ({
    schema: {
      ...SCHEMA,
      sql: `${SCHEMA.sql}\nCREATE TABLE ${table} (id text PRIMARY KEY, revision integer NOT NULL, ${columns});\n`,
    },
    tables: { ...TABLES, [table]: { columns: [], project, workspace: null } },
  });

  it('boots with keys of different types that Postgres compares, and revokes by them', async () => {
    const { core, ofKind } = setup(
      withDependents('comments', 'note_id bigint', { column: 'note_id', through: 'notes' })
    );
    await core.handle(BOOT);
    await core.handle(sync(row(1, 'one')));
    await engines[0]?.query(`INSERT INTO comments VALUES ('c', 1, 1)`);
    await core.handle({ kind: 'revokeProject', requestId: 'r', scope: { projectId: PROJECT } });
    expect(ofKind('answered')).toHaveLength(1);
    expect((await engines[0]?.query('SELECT id FROM comments'))?.rows).toEqual([]);
  });

  it.each<[string, Partial<StoreCoreOptions<Note, 'notes'>>, RegExp]>([
    [
      'an unlogged table that the map leaves out',
      altered(
        'CREATE TABLE labels',
        'CREATE UNLOGGED TABLE secrets (id text);\n\nCREATE TABLE labels'
      ),
      /do not list secrets/,
    ],
    [
      'a second table in one block that the map leaves out',
      altered('\n);\n\n', '\n);\nCREATE TABLE secrets (id text);\n\n'),
      /do not list secrets/,
    ],
    [
      'an id column the table does not have',
      {
        schema: { ...SCHEMA, entities: { notes: 'uuid' } },
        tables: {
          ...TABLES,
          notes: { ...TABLES.notes, overlay: { ...notesOverlay, idColumn: 'uuid' } },
        },
      },
      /the column uuid of notes/,
    ],
    [
      'an id column that is unique only with another',
      altered('id integer PRIMARY KEY', 'UNIQUE (id, title), id integer NOT NULL'),
      /id of notes is not unique/,
    ],
    [
      'an overlay whose deletedColumn the table does not have',
      altered(',\n  deleted_at timestamptz', ''),
      /notes does not have deleted_at/,
    ],
    [
      'a listed column the table does not have',
      altered('', '', { columns: ['titel', 'title'] }),
      /notes does not have titel/,
    ],
    [
      'a foreign key',
      altered('id integer PRIMARY KEY', 'id integer PRIMARY KEY REFERENCES notes'),
      /notes has a foreign key/,
    ],
    ['a column no sync would write', altered('', '', { columns: [] }), /not list title/],
    [
      'workspace: null beside an overlay with workspace_id',
      altered('', '', { workspace: null }),
      /notes has workspace: null/,
    ],
    [
      'a workspace column that can be NULL',
      altered('workspace_id uuid NOT NULL', 'workspace_id uuid'),
      /workspace_id of notes can be NULL/,
    ],
    [
      'a dependent key that Postgres cannot compare with the id of its pivot',
      withDependents('comments', 'note_id text', { column: 'note_id', through: 'notes' }),
      /compare the column note_id of comments with id of notes/,
    ],
    [
      'a link whose second key Postgres cannot compare with the id of its pivot',
      withDependents('links', 'from_id bigint, to_id uuid', {
        columns: ['from_id', 'to_id'],
        through: 'notes',
      }),
      /compare the column to_id of links with id of notes/,
    ],
  ])('fails the boot for %s', async (_name, options, message) => {
    const { core, ofKind } = setup(options);
    const error: unknown = await core.handle(BOOT).catch((e) => e);
    expect(error).toMatchObject({
      failure: 'client-schema',
      message: expect.stringMatching(message),
    });
    expect(ofKind('ready')).toEqual([]);
  });

  it('boots with a second table in one block that the map lists', async () => {
    const { schema } = altered(
      '\n);\n\n',
      '\n);\nCREATE TABLE tags (id text PRIMARY KEY, revision integer NOT NULL);\n\n'
    );
    const { core, ofKind } = setup({
      schema,
      tables: { ...TABLES, tags: { columns: [], project: null, workspace: null } },
    });
    await core.handle(BOOT);
    expect(ofKind('ready')).toHaveLength(1);
  });

  it('boots with columns the store fills itself, and an id made unique by an index', async () => {
    const { core, ofKind } = setup({
      schema: {
        ...SCHEMA,
        sql: SCHEMA.sql
          .replace('id integer PRIMARY KEY', 'id integer NOT NULL')
          .replace(
            'title text NOT NULL,',
            "title text NOT NULL, shape text DEFAULT 'square',\n  size integer GENERATED ALWAYS AS (length(title)) STORED,"
          )
          .replace('\n);\n', '\n);\nCREATE UNIQUE INDEX notes_id ON notes (id) INCLUDE (title);\n'),
      },
    });
    await core.handle(BOOT);
    await core.handle(sync(row(1, 'one')));
    expect(ofKind('synced')).toEqual([{ kind: 'synced', requestId: 'sync' }]);
    expect((await engines[0]?.query('SELECT shape, size FROM notes'))?.rows).toEqual([
      { shape: 'square', size: 3 },
    ]);
  });
});

describe('a number the store core cannot use', () => {
  it.each([
    { retryAttemptCap: Number.NaN },
    { submitTimeoutMs: Number.POSITIVE_INFINITY },
    { submitTimeoutMs: Number.NaN },
  ])('is refused before any boot: %o', (option) => {
    expect(() => setup(option)).toThrow(RangeError);
  });
});
