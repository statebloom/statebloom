// Each step of the coordinator is stored whole or not at all. Every step runs over an engine that fails at
// its first statement, then at its second, until the step has no more: the store and the coordinator are
// then as they were, and the step can be asked for again.
//
// The cases are typed by the coordinator's `Transition`, so a new step does not compile without one,
// and each case has to report the step it stands for.
import { afterEach, describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { optimisticEntity } from '../projection/entity-overlay.js';
import { revokeProject, revokeWorkspace } from '../revoke.js';
import { applySchema } from '../schema-loader.js';
import { STAGED_ROWS_TABLE } from '../store-tables.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import type { ChunkedSyncSink, RowChange } from '../sync/sync-source.js';
import { watched } from '../test/watched-engine.js';
import { bootCoordinator, createSyncBackSinks } from './bindings.js';
import { internalsOf, type Transition, type WritePathCoordinator } from './coordinator.js';
import type { NewIntent, SeedRows, ServerResult } from './machine.js';

interface Row {
  note?: string;
  project_id: string;
  title: string;
  workspace_id: string;
}
type Table = 'notes' | 'tasks';

const TABLES = ['notes', 'tasks'] as const;
const WS = asWorkspaceId('workspace-1');
const PROJECT = 'project-1';
const OTHER_PROJECT = 'project-2';

const table = (name: string): string => `CREATE TABLE ${name} (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  revision integer NOT NULL,
  title text,
  note text,
  deleted_at timestamptz
);
`;
const SCHEMA = {
  entities: { notes: 'id', tasks: 'id' },
  sql: `${table('tasks')}\n${table('notes')}`,
};
const SCOPED = { notes: 'workspace_id', tasks: 'workspace_id' };
const PROJECT_TABLES = {
  notes: { column: 'project_id', idColumn: 'id', kind: 'direct' },
  tasks: { column: 'project_id', idColumn: 'id', kind: 'direct' },
} as const;

// Task 7 and note 7 are two entities. Entity 9 has no row: it is created.
const ENTITIES = TABLES.flatMap((name) => ['7', '8', '9'].map((id) => [name, id] as const));

type Write = NewIntent<Row, Table>;
const edit = (id: string, title: string, more: Partial<Write> = {}): Write => ({
  auditLabel: 'row.edit',
  change: { title },
  entityId: asEntityId('7'),
  entityTable: 'tasks',
  op: 'update' as const,
  expectedRevision: 1,
  id: asIntentId(id),
  createdAt: 1,
  ...more,
});
const create = (id: string, title: string): Write => ({
  ...edit(id, title),
  change: { project_id: PROJECT, title, workspace_id: WS },
  entityId: asEntityId('9'),
  op: 'create',
  expectedRevision: 0,
});
const row = (id: string, revision: number, title: string): RowChange => ({
  op: 'upsert',
  row: { id, project_id: PROJECT, revision, title, workspace_id: WS },
});
const ACK: ServerResult<Row> = { rebaseSiblings: true, serverRevision: 2, kind: 'ack' };
const CREATED: ServerResult<Row> = { rebaseSiblings: true, serverRevision: 1, kind: 'ack' };
const REFUSED: ServerResult<Row> = { kind: 'reject' };
const CONFLICT: ServerResult<Row> = {
  serverRevision: 5,
  serverValue: { project_id: PROJECT, title: 'theirs', workspace_id: WS },
  kind: 'conflict',
};

/** A write the server refuses at once: an attempt at another one counts only beside such an answer. */
const BESIDE = asIntentId('beside');

/** A booted store, with a server that answers what the case says. */
interface Store {
  /** Lets the server answer the writes it has received, and those that follow. */
  answer(result: ServerResult<Row>): void;
  readonly coordinator: WritePathCoordinator<Row, Table>;
  readonly engine: PgliteEngine;
  /** The flush under way that `send` started. */
  flushing: Promise<void>;
  /** Starts a flush and waits until the server has the write, without an answer. */
  send(): Promise<void>;
  readonly sink: ChunkedSyncSink;
}

async function tableRows(engine: PgliteEngine): Promise<SeedRows<Row>> {
  const rows: Record<string, Record<string, { revision: number; value: Row }>> = {};
  for (const name of TABLES) {
    const found = await engine.query<Row & { id: string; revision: number }>(
      `SELECT * FROM ${name} ORDER BY id`
    );
    rows[name] = Object.fromEntries(
      found.rows.map((it) => [it.id, { revision: it.revision, value: it }])
    );
  }
  return rows;
}

/** Rows per chunk: no case but those of a chunked batch has more in a batch. */
const CHUNK = 2;

async function openStore(engine: PgliteEngine): Promise<Store> {
  let answered = Promise.withResolvers<ServerResult<Row>>();
  let received = Promise.withResolvers<void>();
  const coordinator = await bootCoordinator<Row, Table>({
    base: await tableRows(engine),
    engine,
    retryAttemptCap: 1,
    schema: SCHEMA,
    scheduleRetry: () => {},
    submit: {
      submit: ({ id }) => {
        if (id === BESIDE) return Promise.resolve(REFUSED);
        received.resolve();
        return answered.promise;
      },
    },
    workspaceId: WS,
  });
  const columns = ['workspace_id', 'project_id', 'title', 'note'];
  const store: Store = {
    answer(result) {
      answered.resolve(result);
      answered = Promise.withResolvers();
      answered.resolve(result);
    },
    coordinator,
    engine,
    flushing: Promise.resolve(),
    async send() {
      received = Promise.withResolvers();
      store.flushing = coordinator.flush();
      store.flushing.catch(() => {}); // the case awaits it
      await Promise.race([received.promise, store.flushing]);
    },
    sink: createSyncBackSinks<Row>(
      createBaseTableSink(
        engine,
        [
          { columns, table: 'tasks' },
          { columns, table: 'notes' },
        ],
        { chunkRows: CHUNK }
      ),
      [
        { coordinator, baseTable: 'tasks' },
        { coordinator, baseTable: 'notes' },
      ]
    ),
  };
  return store;
}

const LARGE = ['7', '10', '11', '12', '13'];
/** Leaves out task 8, and task 9, which is a confirmed create. */
const SNAPSHOT: ReadonlyArray<RowChange> = [
  { op: 'reset' },
  ...LARGE.map((id) => row(id, 3, `snapshot ${id}`)),
  { op: 'snapshot-end' },
];

interface Case {
  /** The step under test. Run again after a failure, it finishes the step. */
  act(store: Store): Promise<unknown>;
  /** Leaves the store as the step finds it. */
  arrange?(store: Store): Promise<unknown>;
  /** What the store does anyway after the step, when doing it again already does some of it. */
  goOn?(store: Store): Promise<unknown>;
  name: string;
}

/** An answer to a write the server has: `first` was sent, `behind` were made after it. */
const answered = (
  name: string,
  result: ServerResult<Row>,
  first: Write,
  ...behind: ReadonlyArray<Write>
): Case => ({
  async act(store) {
    store.answer(result);
    const { flushing } = store;
    store.flushing = Promise.resolve();
    await flushing;
    // Nothing is left to do unless storing the answer failed: the write is then sent again.
    if (
      store.coordinator.snapshot().intents.some((it) => it.id === first.id && isOpen(it.status))
    ) {
      await store.coordinator.flush();
    }
  },
  async arrange(store) {
    await store.coordinator.emit(first);
    await store.send();
    for (const it of behind) await store.coordinator.emit(it);
  },
  goOn: (store) => store.coordinator.flush(),
  name,
});
const isOpen = (status: string): boolean => status === 'queued' || status === 'pending';

/** Sends `write`, has it answered, and leaves the answer stored. */
async function settle(store: Store, write: Write, result: ServerResult<Row>): Promise<void> {
  await store.coordinator.emit(write);
  await store.send();
  store.answer(result);
  await store.flushing;
}

const CASES: Readonly<Record<Transition, ReadonlyArray<Case>>> = {
  answer: [
    answered('an ack', ACK, edit('i1', 'mine')),
    answered(
      'an ack that rebases a later write',
      ACK,
      edit('i1', 'mine'),
      edit('i2', 'x', { change: { note: 'later' } })
    ),
    answered('a refusal', REFUSED, edit('i1', 'mine')),
    answered('a conflict', CONFLICT, edit('i1', 'mine')),
    answered(
      'the refusal of a create with writes behind it',
      REFUSED,
      create('i1', 'new'),
      {
        ...create('i2', 'renamed'),
        change: { title: 'renamed' },
        op: 'update',
        expectedRevision: 1,
      },
      { ...create('i3', 'x'), change: { note: 'later' }, op: 'update', expectedRevision: 1 }
    ),
    answered(
      'a conflict of a create with an edit behind it',
      CONFLICT,
      create('i1', 'new'),
      { ...create('i2', 'renamed'), op: 'update', expectedRevision: 1 }
    ),
  ],
  claim: [
    {
      act: (store) => store.send(),
      arrange: (store) => store.coordinator.emit(edit('i1', 'mine')),
      name: 'a write is sent',
    },
  ],
  collect: [
    {
      act: (store) => store.coordinator.collectGarbage(),
      async arrange(store) {
        await store.coordinator.emit(edit('i1', 'first'));
        await store.coordinator.emit(edit('i2', 'second'));
      },
      name: 'a replaced write is collected',
    },
  ],
  discard: [
    {
      act: ({ coordinator, engine }) =>
        revokeWorkspace({
          coordinator,
          engine,
          schema: SCHEMA,
          scopedTables: SCOPED,
          workspaceId: WS,
        }),
      arrange: (store) => store.coordinator.emit(edit('i1', 'mine')),
      name: 'the workspace is revoked',
    },
  ],
  dismiss: [
    {
      act: (store) => store.coordinator.acknowledgeReject(asIntentId('i1')),
      arrange: (store) => settle(store, edit('i1', 'mine'), REFUSED),
      name: 'a refusal is acknowledged',
    },
    {
      act: (store) => store.coordinator.clearConflict(asIntentId('i1')),
      arrange: (store) => settle(store, edit('i1', 'mine'), CONFLICT),
      name: 'a conflict is resolved',
    },
    {
      act: (store) => store.coordinator.discardUnanswered(asIntentId('i1')),
      async arrange(store) {
        await store.coordinator.emit(edit(BESIDE, 'refused', { entityId: asEntityId('8') }));
        await settle(store, edit('i1', 'mine'), { retryAfterMs: 1, kind: 'retry' });
        await store.coordinator.acknowledgeReject(BESIDE);
      },
      name: 'an unanswered write is discarded',
    },
    {
      act: (store) => store.coordinator.discardUnanswered(asIntentId('i1')),
      async arrange(store) {
        await store.coordinator.emit(edit(BESIDE, 'refused', { entityId: asEntityId('8') }));
        await settle(store, create('i1', 'new'), { retryAfterMs: 1, kind: 'retry' });
        await store.coordinator.acknowledgeReject(BESIDE);
        await store.coordinator.emit({
          ...create('i2', 'renamed'),
          op: 'update',
          expectedRevision: 1,
        });
      },
      name: 'an unanswered create is discarded with an edit of it',
    },
  ],
  emit: [
    { act: (store) => store.coordinator.emit(edit('i1', 'mine')), name: 'an edit' },
    { act: (store) => store.coordinator.emit(create('i1', 'new')), name: 'a create' },
    {
      act: (store) => store.coordinator.emit(edit('i2', 'second')),
      arrange: (store) => store.coordinator.emit(edit('i1', 'first')),
      name: 'an edit that replaces an unsent one',
    },
    {
      act: (store) =>
        store.coordinator.emit({ ...create('i2', 'late'), op: 'update', expectedRevision: 1 }),
      async arrange(store) {
        await settle(store, create('i1', 'new'), REFUSED);
        await store.sink.applyChanges('tasks', [row('9', 1, 'theirs')]);
      },
      name: 'an edit that is a conflict from the start',
    },
  ],
  revoke: [
    {
      act: ({ coordinator, engine }) =>
        revokeProject({
          coordinator,
          engine,
          projectId: asProjectId(PROJECT),
          scopedTables: PROJECT_TABLES,
        }),
      async arrange(store) {
        await settle(store, edit('i1', 'mine'), CONFLICT);
        await store.coordinator.emit(edit('i2', 'again', { change: { note: 'unsent' } }));
        await store.coordinator.emit(edit('i3', 'a note', { entityTable: 'notes' }));
      },
      name: 'a project is revoked',
    },
  ],
  stage: [
    {
      act: (store) => store.sink.applyChanges('tasks', SNAPSHOT),
      async arrange(store) {
        await settle(store, create('i1', 'new'), CREATED);
        await store.coordinator.emit(edit('i2', 'a note', { entityTable: 'notes' }));
      },
      name: 'a snapshot of several chunks replaces the table',
    },
  ],
  sync: [
    {
      act: (store) => store.sink.applyChanges('tasks', [row('7', 2, 'mine'), row('8', 2, 'new')]),
      arrange: (store) => settle(store, edit('i1', 'mine'), ACK),
      name: 'a batch takes over a confirmed write',
    },
    {
      act: (store) => store.sink.applyChanges('tasks', [{ key: { id: '9' }, op: 'delete' }]),
      arrange: (store) => settle(store, create('i1', 'new'), CREATED),
      name: 'a batch deletes a confirmed create',
    },
    {
      act: (store) =>
        store.sink.applyChanges('tasks', [
          { op: 'reset' },
          row('8', 3, 'from the snapshot'),
          { op: 'snapshot-end' },
        ]),
      async arrange(store) {
        await settle(store, create('i1', 'new'), CREATED);
        await store.coordinator.emit(edit('i2', 'a note', { entityTable: 'notes' }));
      },
      name: 'a snapshot leaves out a row and a confirmed create',
    },
  ],
};

async function overlay(engine: PgliteEngine, name: Table) {
  const descriptor = {
    baseTable: name,
    passthroughTypes: {},
    scopeColumns: [{ name: 'project_id', pgType: 'text' }],
  } as const;
  const query = createQueryBuilder<object>()
    .selectFrom((qb) => optimisticEntity(qb as never, descriptor, ['title', 'note']).as('t'))
    .selectAll()
    .compile();
  const { rows } = await engine.query<{
    id: string;
    note: string | null;
    optimistic: boolean;
    title: string | null;
  }>(query.sql, query.parameters);
  return new Map(rows.map((it) => [it.id, it]));
}

/** What the user sees of each entity, by the coordinator and by the SQL overlay, which must agree. */
async function shown(engine: PgliteEngine, coordinator: WritePathCoordinator<Row, Table>) {
  const overlays = { notes: await overlay(engine, 'notes'), tasks: await overlay(engine, 'tasks') };
  const entities: Record<string, unknown> = {};
  for (const [name, id] of ENTITIES) {
    const projected = coordinator.project(name, asEntityId(id));
    const sql = overlays[name].get(id);
    const found = projected && {
      note: projected.value.note ?? null,
      optimistic: projected.optimistic,
      title: projected.value.title,
    };
    expect(found, `${name} ${id}: project and the SQL overlay`).toEqual(
      sql && { note: sql.note, optimistic: sql.optimistic, title: sql.title }
    );
    entities[`${name} ${id}`] = found;
  }
  return entities;
}

const statuses = async (engine: PgliteEngine) =>
  (
    await engine.query<{ expected_revision: number; id: string; status: string }>(
      'SELECT id, status, expected_revision FROM statebloom_intents ORDER BY id'
    )
  ).rows.map((it) => [it.id, it.status, it.expected_revision]);

/** Everything a caller, a query or the next step can read of the store. */
async function stateOf({ coordinator, engine }: Store) {
  return {
    conflicts: coordinator.listConflicts(),
    entities: await shown(engine, coordinator),
    refused: coordinator.listRejects().filter((it) => it.reason === 'refused'),
    rows: await tableRows(engine),
    stored: await statuses(engine),
  };
}

const engines: PgliteEngine[] = [];
afterEach(async () => {
  await Promise.all(engines.splice(0).map((engine) => engine.close()));
});

/** The store as the step of `it` finds it. `at` is told of each statement before it runs. */
async function arranged(it: Pick<Case, 'arrange'>, at: () => void = () => {}): Promise<Store> {
  const engine = await openEngine();
  engines.push(engine);
  await applySchema(engine, SCHEMA);
  await engine.exec(
    TABLES.map(
      (name) => `INSERT INTO ${name} (id, workspace_id, project_id, revision, title) VALUES
        ('7', '${WS}', '${name === 'tasks' ? PROJECT : OTHER_PROJECT}', 1, '${name} 7'),
        ('8', '${WS}', '${OTHER_PROJECT}', 1, '${name} 8');`
    ).join('\n')
  );
  const store = await openStore(
    watched(engine, (sql) => {
      if (sql !== undefined) at();
    })
  );
  await it.arrange?.(store);
  return store;
}

const cases = Object.entries(CASES).flatMap(([transition, of]) =>
  of.map((it) => ({ name: `${transition}: ${it.name}`, step: it, transition }))
);

describe.each(cases)('$name', ({ step, transition }) => {
  it('leaves everything as it was when a statement fails, and is stored when asked again', async () => {
    const undisturbed = await arranged(step);
    const told: string[] = [];
    internalsOf(undisturbed.coordinator).onCommit((it) => told.push(it.transition));
    const before = await stateOf(undisturbed);
    await step.act(undisturbed);
    expect(told).toContain(transition);
    await step.goOn?.(undisturbed);
    const after = await stateOf(undisturbed);
    expect(after).not.toEqual(before);

    const full = new Error('the engine is out of memory');
    for (let failing = 1; ; failing += 1) {
      let statements = 0;
      let isArmed = false;
      const store = await arranged(step, () => {
        if (!isArmed) return;
        statements += 1;
        if (statements === failing) throw full;
      });
      isArmed = true;
      const outcome: unknown = await step.act(store).then(
        () => 'stored',
        (error: unknown) => error
      );
      isArmed = false;
      if (statements < failing) {
        expect(outcome).toBe('stored');
        expect(failing).toBeGreaterThan(1);
        return;
      }
      expect(outcome, `statement ${failing}`).toBe(full);
      expect(await stateOf(store), `statement ${failing}`).toEqual(before);

      await step.act(store);
      await step.goOn?.(store);
      expect(await stateOf(store), `again after statement ${failing}`).toEqual(after);
    }
  });
});

describe('a batch of several chunks', () => {
  const titles = async ({ engine }: Store, of = 'tasks') =>
    (await engine.query<{ title: string }>(`SELECT title FROM ${of} ORDER BY title`)).rows.map(
      (it) => it.title
    );
  const hasStagedRows = async ({ engine }: Store) =>
    (
      await engine.query<{ there: boolean }>('SELECT to_regclass($1) IS NOT NULL AS there', [
        STAGED_ROWS_TABLE,
      ])
    ).rows[0]?.there;

  it('is there up to a whole chunk, and delivered again gives the same', async () => {
    const store = await arranged({});
    const batch = [
      ...LARGE.map((id) => row(id, 3, `new ${id}`)),
      { key: { id: '8' }, op: 'delete' } as const,
    ];
    const between: string[][] = [];
    await store.sink.applyChanges('tasks', batch, async () => {
      between.push(await titles(store));
    });
    expect(between).toEqual([
      ['new 10', 'new 7', 'tasks 8'],
      ['new 10', 'new 11', 'new 12', 'new 7', 'tasks 8'],
    ]);
    const whole = ['new 10', 'new 11', 'new 12', 'new 13', 'new 7'];
    expect(await titles(store)).toEqual(whole);
    await store.sink.applyChanges('tasks', batch);
    expect(await titles(store)).toEqual(whole);
  });

  /** Runs `revoke` after chunk `after` of the snapshot, and gives how the batch ended. */
  async function revokedAfter(after: number, revoke: (store: Store) => Promise<void>) {
    const store = await arranged({});
    let chunks = 0;
    const outcome = await store.sink
      .applyChanges('tasks', SNAPSHOT, async () => {
        chunks += 1;
        if (chunks === after) await revoke(store);
      })
      .then(
        () => 'applied',
        (error: Error) => error.message
      );
    return { outcome, store };
  }
  const revokeTheProject = ({ coordinator, engine }: Store) =>
    revokeProject({
      coordinator,
      engine,
      projectId: asProjectId(PROJECT),
      scopedTables: PROJECT_TABLES,
    });

  // The snapshot has three chunks of rows and the one that puts them in place.
  it.each([1, 2, 3])(
    'never brings back the rows of a project revoked after chunk %i',
    async (after) => {
      const { outcome, store } = await revokedAfter(after, revokeTheProject);
      expect(outcome).toMatch(/access was revoked/);
      // Task 8 is of the other project: the table keeps it, as it was.
      expect(await titles(store)).toEqual(['tasks 8']);
      expect(await hasStagedRows(store)).toBe(false);
      expect(store.coordinator.project('tasks', asEntityId('7'))).toBeUndefined();

      await store.sink.applyChanges('tasks', [{ op: 'reset' }, row('8', 4, 'allowed')]);
      expect(await titles(store)).toEqual(['allowed']);
    }
  );

  it('never brings back the rows of a revoked workspace', async () => {
    const { outcome, store } = await revokedAfter(2, ({ coordinator, engine }) =>
      revokeWorkspace({
        coordinator,
        engine,
        schema: SCHEMA,
        scopedTables: SCOPED,
        workspaceId: WS,
      })
    );
    expect(outcome).toMatch(/access was revoked/);
    expect(await titles(store)).toEqual([]);
    expect(await hasStagedRows(store)).toBe(false);
  });

  it('ends the same way for a table that takes no writes', async () => {
    const store = await arranged({});
    const { coordinator, engine } = store;
    const columns = ['workspace_id', 'project_id', 'title', 'note'];
    const sink = createSyncBackSinks<Row>(
      createBaseTableSink(engine, [{ columns, table: 'notes' }], { chunkRows: CHUNK }),
      [{ coordinator, baseTable: 'tasks' }]
    );
    let chunks = 0;
    await expect(
      sink.applyChanges('notes', SNAPSHOT.slice(1, -1), async () => {
        chunks += 1;
        if (chunks === 1) await revokeTheProject(store);
      })
    ).rejects.toThrow(/access was revoked/);
    // The first chunk had moved note 7 to the revoked project.
    expect(await titles(store, 'notes')).toEqual(['notes 8']);
  });
});

describe('an attempt without an answer', () => {
  it.each([
    { fails: () => Promise.reject(new Error('offline')), name: 'a submit that throws' },
    { fails: async () => ({ retryAfterMs: 1, kind: 'retry' }) as const, name: 'a retry verdict' },
  ])('$name stores nothing: the row still says the write was sent', async ({ fails }) => {
    const engine = await openEngine();
    engines.push(engine);
    let statements = 0;
    const received = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const coordinator = await bootCoordinator<Row, Table>({
      engine: watched(engine, (sql) => {
        if (sql !== undefined) statements += 1;
      }),
      schema: SCHEMA,
      scheduleRetry: () => {},
      submit: {
        async submit() {
          received.resolve();
          await answer.promise;
          return fails();
        },
      },
      workspaceId: WS,
    });
    await coordinator.emit(edit('i1', 'mine'));
    const flushing = coordinator.flush();
    await received.promise;
    statements = 0;
    answer.resolve();
    await flushing;

    expect(statements).toBe(0);
    expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['queued']);
    expect(await statuses(engine)).toEqual([['i1', 'pending', 1]]);
  });
});
