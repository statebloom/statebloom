// A store stopped at any moment boots with a step whole or not at all, and so does one whose storage
// refuses a flush. Every durable step runs over a disk the test holds. The disk is kept before and
// after each statement and each flush, and each state of it is booted as the next worker would.
//
// The cases are typed by the coordinator's `Transition`, so a new step does not compile without one,
// and each case has to report the step it stands for.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { createQueryBuilder } from '../client-db.js';
import type { PgliteEngine } from '../engine.js';
import { optimisticEntity } from '../projection/entity-overlay.js';
import { recordRevocation } from '../revocation.js';
import { evictProject, revokeWorkspace } from '../revoke.js';
import { bootSchema } from '../schema-loader.js';
import { tableExists } from '../store-meta.js';
import { STAGED_ROWS_TABLE } from '../store-tables.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import type { ChunkedSyncSink, RowChange } from '../sync/sync-source.js';
import { Disk, type Files } from '../test/disk.js';
import { watched } from '../test/watched-engine.js';
import { bootCoordinator, createSyncBackSinks, wipeStore } from './bindings.js';
import { internalsOf, type Transition, type WritePathCoordinator } from './coordinator.js';
import type { NewIntent, SeedRows, ServerResult } from './machine.js';
import { countQuarantinedIntents } from './quarantine.js';

interface Row {
  note?: string;
  project_id: string;
  title: string;
  workspace_id: string;
}
type Table = 'notes' | 'tasks';

const TABLES = ['notes', 'tasks'] as const;
const USER = 'user-1';
const WS = asWorkspaceId('workspace-1');
const PROJECT = 'project-1';
const OTHER_PROJECT = 'project-2';

const table = (name: string, more = ''): string => `CREATE TABLE ${name} (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  revision integer NOT NULL,
  title text,
  note text,${more}
  deleted_at timestamptz
);
`;
const SCHEMA = {
  entities: { notes: 'id', tasks: 'id' },
  sql: `${table('tasks')}\n${table('notes')}`,
  version: 1,
};
const NEXT_SCHEMA = {
  ...SCHEMA,
  sql: `${table('tasks', '\n  due date,')}\n${table('notes')}`,
  version: 2,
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
  expectedRevision: 1,
  id: asIntentId(id),
  ts: 1,
  ...more,
});
const create = (id: string, title: string): Write => ({
  ...edit(id, title),
  change: { project_id: PROJECT, title, workspace_id: WS },
  entityId: asEntityId('9'),
  expectedRevision: 0,
});
const row = (id: string, revision: number, title: string): RowChange => ({
  op: 'upsert',
  row: { id, project_id: PROJECT, revision, title, workspace_id: WS },
});
const ACK: ServerResult<Row> = { rebaseSiblings: true, serverRevision: 2, type: 'ack' };
const CREATED: ServerResult<Row> = { rebaseSiblings: true, serverRevision: 1, type: 'ack' };
const REFUSED: ServerResult<Row> = { type: 'reject' };
const CONFLICT: ServerResult<Row> = {
  currentRevision: 5,
  currentValue: { project_id: PROJECT, title: 'theirs', workspace_id: WS },
  type: 'conflict',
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
    entities: SCHEMA.entities,
    retryAttemptCap: 1,
    scheduleRetry: () => {},
    submit: {
      submit: ({ id }) => {
        if (id === BESIDE) return Promise.resolve(REFUSED);
        received.resolve();
        return answered.promise;
      },
    },
    userId: USER,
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
        { coordinator, overlayTable: 'tasks' },
        { coordinator, overlayTable: 'notes' },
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
  /** Once its record is stored, a boot finishes the step that did not. */
  resumes?: true;
  /** The schema of the next boot; `SCHEMA` when absent. */
  schema?: typeof SCHEMA;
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
      { ...create('i2', 'renamed'), change: { title: 'renamed' }, expectedRevision: 1 },
      { ...create('i3', 'x'), change: { note: 'later' }, expectedRevision: 1 }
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
      act: (store) => store.coordinator.gc(),
      async arrange(store) {
        await store.coordinator.emit(edit('i1', 'first'));
        await store.coordinator.emit(edit('i2', 'second'));
      },
      name: 'a replaced write is collected',
    },
    {
      act: (store) =>
        internalsOf(store.coordinator).collectCreates('tasks', new Set([asEntityId('9')])),
      arrange: (store) => settle(store, create('i1', 'new'), CREATED),
      name: 'a confirmed create is collected ahead of a base sink without a transaction',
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
      resumes: true,
    },
    {
      act: ({ coordinator, engine }) => wipeStore({ coordinator, engine, schema: SCHEMA }),
      arrange: (store) => store.coordinator.emit(edit('i1', 'mine')),
      name: 'the store is wiped',
    },
  ],
  dismiss: [
    {
      act: (store) => store.coordinator.acknowledgeReject(asIntentId('i1')),
      arrange: (store) => settle(store, edit('i1', 'mine'), REFUSED),
      name: 'a refusal is acknowledged',
    },
    {
      act: (store) => store.coordinator.resolveConflict(asIntentId('i1')),
      arrange: (store) => settle(store, edit('i1', 'mine'), CONFLICT),
      name: 'a conflict is resolved',
    },
    {
      act: (store) => store.coordinator.discardUnanswered(asIntentId('i1')),
      async arrange(store) {
        await store.coordinator.emit(edit(BESIDE, 'refused', { entityId: asEntityId('8') }));
        await settle(store, edit('i1', 'mine'), { retryAfterMs: 1, type: 'retry' });
        await store.coordinator.acknowledgeReject(BESIDE);
      },
      name: 'an unanswered write is discarded',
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
  ],
  evict: [
    {
      act: ({ coordinator, engine }) =>
        evictProject({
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
      resumes: true,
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

/** The steps of a boot, which run before there is a coordinator. */
const BOOTS: ReadonlyArray<Case> = [
  {
    act: ({ engine }) => bootSchema(engine, NEXT_SCHEMA, USER, WS),
    arrange: (store) => store.coordinator.emit(edit('i1', 'mine')),
    name: 'a new schema version discards the synced rows',
    schema: NEXT_SCHEMA,
  },
  {
    act: ({ engine }) => openStore(engine),
    async arrange(store) {
      await store.coordinator.emit(edit('i1', 'first'));
      await store.coordinator.emit(edit('i2', 'second'));
    },
    name: 'a boot deletes a replaced write',
  },
  {
    act: ({ engine }) => bootSchema(engine, NEXT_SCHEMA, USER, WS),
    async arrange({ coordinator, engine }) {
      await coordinator.emit(edit('i1', 'mine'));
      await coordinator.emit(edit('i2', 'a note', { entityTable: 'notes' }));
      await recordRevocation(engine, {
        kind: 'project',
        projectId: asProjectId(PROJECT),
        scopedTables: PROJECT_TABLES,
      });
    },
    name: 'a boot finishes the revocation of a project',
    schema: NEXT_SCHEMA,
  },
  {
    act: ({ engine }) => bootSchema(engine, NEXT_SCHEMA, USER, WS),
    async arrange({ coordinator, engine }) {
      await coordinator.emit(edit('i1', 'mine'));
      await recordRevocation(engine, {
        defined: [...TABLES],
        kind: 'workspace',
        scopedTables: SCOPED,
        workspaceId: WS,
      });
    },
    name: 'a boot finishes the revocation of the workspace',
    schema: NEXT_SCHEMA,
  },
  {
    act: ({ engine }) => openStore(engine),
    async arrange(store) {
      await store.coordinator.emit(edit('i1', 'mine'));
      await store.engine.exec(`INSERT INTO intents
        (id, entity_table, entity_id, workspace_id, change, expected_revision, audit_label, status, ts)
        VALUES ('i9', 'notes', '7', '${WS}', '{}', 1, 'row.edit', 'unknown', 9);`);
    },
    name: 'a boot quarantines a write it cannot read',
  },
];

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
      'SELECT id, status, expected_revision FROM intents ORDER BY id'
    )
  ).rows.map((it) => [it.id, it.status, it.expected_revision]);

/** What the next worker finds on `files`, and what it sends. */
async function booted(files: Files, schema: typeof SCHEMA) {
  const engine = await new Disk(files).open();
  await bootSchema(engine, schema, USER, WS);
  expect(await tableExists(engine, STAGED_ROWS_TABLE)).toBe(false);
  const stored = await statuses(engine);
  const sent: unknown[] = [];
  const coordinator = await bootCoordinator<Row, Table>({
    base: await tableRows(engine),
    engine,
    entities: schema.entities,
    scheduleRetry: () => {},
    submit: {
      async submit({ change, entityId, entityTable, expectedRevision, id }) {
        sent.push({ change, entityId, entityTable, expectedRevision, id });
        return { retryAfterMs: 1, type: 'retry' };
      },
    },
    userId: USER,
    workspaceId: WS,
  });
  const found = {
    conflicts: coordinator.listConflicts(),
    entities: await shown(engine, coordinator),
    quarantined: await countQuarantinedIntents(engine),
    rejects: coordinator.listRejects(),
    sent,
    stored,
  };
  await coordinator.flush();
  await engine.close();
  return found;
}

/** What the coordinator tells a caller of each write. */
function reported({ coordinator }: Store): unknown {
  return {
    conflicts: coordinator.listConflicts().map((it) => it.intentId),
    rejects: coordinator.listRejects().map((it) => it.intentId),
    statuses: coordinator.snapshot().intents.map((it) => [it.id, it.status]),
  };
}

let seeded: Files = new Map();
beforeAll(async () => {
  const disk = new Disk();
  const engine = await disk.open();
  await bootSchema(engine, SCHEMA, USER, WS);
  await engine.exec(
    TABLES.map(
      (name) => `INSERT INTO ${name} (id, workspace_id, project_id, revision, title) VALUES
        ('7', '${WS}', '${name === 'tasks' ? PROJECT : OTHER_PROJECT}', 1, '${name} 7'),
        ('8', '${WS}', '${OTHER_PROJECT}', 1, '${name} 8');`
    ).join('\n')
  );
  await engine.close();
  seeded = disk.files;
});
afterAll(() => {
  seeded = new Map();
});

/** The store as the step of `it` finds it, on a disk of its own. */
async function arranged(it: Case, at: () => void = () => {}) {
  const disk = new Disk(seeded);
  const engine = await disk.open();
  const store = await openStore(watched(engine, () => at()));
  await it.arrange?.(store);
  return { disk, engine, store };
}

const cases = [
  ...Object.entries(CASES).flatMap(([transition, of]) =>
    of.map((it) => ({ it, name: `${transition}: ${it.name}`, schema: SCHEMA, transition }))
  ),
  ...BOOTS.map((it) => ({
    it,
    name: `boot: ${it.name}`,
    schema: it.schema ?? SCHEMA,
    transition: undefined,
  })),
];

describe.each(cases)('$name', ({ it: step, schema, transition }) => {
  it('is there whole or not at all, wherever the store stops', async () => {
    let at: () => void = () => {};
    const { disk, engine, store } = await arranged(step, () => at());
    const told: string[] = [];
    internalsOf(store.coordinator).onCommit((committed) => told.push(committed.transition));
    const before = { files: disk.files, reported: reported(store) };
    const stops: Array<{ files: Files; reported: unknown }> = [];
    at = () => stops.push({ files: disk.files, reported: reported(store) });
    disk.onFlush = async (write) => {
      at();
      await write();
      at();
    };

    await step.act(store);
    at();
    if (transition !== undefined) expect(told).toContain(transition);

    const found = new Map<Files, unknown>();
    for (const { files } of [before, ...stops]) {
      if (found.has(files)) continue;
      const { stored, ...rest } = await booted(files, schema);
      // A boot does again what it was stopped in, so only what it leads to counts.
      found.set(files, transition === undefined ? rest : { ...rest, stored });
    }
    const first = found.get(before.files);
    const last = found.get(disk.files);
    // The step is stored once it is done.
    if (transition === undefined) expect(last).toEqual(first);
    else expect(last).not.toEqual(first);
    let stored = false;
    for (const [index, stop] of stops.entries()) {
      const state = found.get(stop.files);
      const isLast = JSON.stringify(state) === JSON.stringify(last);
      if (!isLast) expect(state, `stop ${index} of ${stops.length}`).toEqual(first);
      if (stored) expect(isLast, `stop ${index} went back`).toBe(true);
      stored ||= isLast;
      // `emit` appends first: later writes of the same task read the log. It has not resolved yet.
      if (!stored && transition !== 'emit') expect(stop.reported).toEqual(before.reported);
    }
    await engine.close();
  });

  it.each([
    { failures: 1, name: 'once' },
    { failures: Number.POSITIVE_INFINITY, name: 'for good' },
  ])('loses nothing and invents nothing when a flush fails $name', async ({ failures }) => {
    const full = new Error('QuotaExceededError');
    const undisturbed = await arranged(step);
    const before = await booted(undisturbed.disk.files, schema);
    await step.act(undisturbed.store);
    await step.goOn?.(undisturbed.store);
    const after = await booted(undisturbed.disk.files, schema);
    await undisturbed.engine.close();
    let resumed = false;
    // Fail the first flush of the step, then the second, until the step has no more.
    for (let failing = 1; ; failing += 1) {
      const { disk, engine, store } = await arranged(step);
      let flushes = 0;
      let failed = 0;
      disk.onFlush = async (write) => {
        flushes += 1;
        if (flushes >= failing && failed < failures) {
          failed += 1;
          throw full;
        }
        await write();
      };
      const outcome = await step.act(store).then(
        () => 'stored',
        (error: unknown) => error
      );
      disk.onFlush = (write) => write(); // storage takes writes again
      if (failed === 0) {
        await engine.close();
        expect(failing).toBeGreaterThan(1);
        expect(resumed).toBe(step.resumes === true);
        return;
      }
      if (transition !== undefined) {
        expect(outcome).toMatchObject({ cause: full, name: 'StorageFlushError' });
      }

      // The store answers from storage, and memory agrees with it: nothing of the step is there. The
      // next boot finds the same, or finishes a step whose record was stored.
      const now = await booted(disk.files, schema);
      if (transition !== undefined) {
        resumed ||= JSON.stringify(now) !== JSON.stringify(before);
        expect(now).toEqual(resumed ? after : before);
        expect(await statuses(engine)).toEqual(before.stored);
        expect(await shown(engine, store.coordinator)).toEqual(before.entities);
        const { conflicts, rejects } = before;
        expect(store.coordinator.listConflicts()).toEqual(conflicts);
        const refused = store.coordinator.listRejects().filter((it) => it.reason === 'refused');
        expect(refused).toEqual(rejects);
      }

      // The caller was told, so it can ask again, and the step is then stored.
      await step.act(store);
      await step.goOn?.(store);
      expect(await booted(disk.files, schema)).toEqual(after);
      await engine.close();
    }
  });
});

describe('a batch of several chunks', () => {
  const LOADED: Case = { act: async () => {}, name: 'a store with rows' };
  const titles = async (engine: PgliteEngine, of = 'tasks') =>
    (await engine.query<{ title: string }>(`SELECT title FROM ${of} ORDER BY title`)).rows.map(
      (it) => it.title
    );

  it('is there up to a whole chunk, wherever the store stops, and delivered again gives the same', async () => {
    const { disk, engine, store } = await arranged(LOADED);
    const batch = [
      ...LARGE.map((id) => row(id, 3, `new ${id}`)),
      { key: { id: '8' }, op: 'delete' } as const,
    ];
    const stops = new Set<Files>([disk.files]);
    disk.onFlush = async (write) => {
      await write();
      stops.add(disk.files);
    };
    await store.sink.applyChanges('tasks', batch);
    const whole = await titles(engine);
    await engine.close();

    const found: string[][] = [];
    for (const files of stops) {
      const next = await new Disk(files).open();
      const again = await openStore(next);
      const now = await titles(next);
      if (JSON.stringify(now) !== JSON.stringify(found.at(-1))) found.push(now);
      await again.sink.applyChanges('tasks', batch);
      expect(await titles(next)).toEqual(whole);
      await next.close();
    }
    expect(found).toEqual([
      ['tasks 7', 'tasks 8'],
      ['new 10', 'new 7', 'tasks 8'],
      ['new 10', 'new 11', 'new 12', 'new 7', 'tasks 8'],
      ['new 10', 'new 11', 'new 12', 'new 13', 'new 7'],
    ]);
  });

  /** Runs `revoke` after chunk `after` of the snapshot, and gives how the batch ended. */
  async function revokedAfter(after: number, revoke: (store: Store) => Promise<void>) {
    const { disk, engine, store } = await arranged(LOADED);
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
    return { disk, engine, outcome, store };
  }
  const revokeProject = ({ coordinator, engine }: Store) =>
    evictProject({
      coordinator,
      engine,
      projectId: asProjectId(PROJECT),
      scopedTables: PROJECT_TABLES,
    });

  // The snapshot has three chunks of rows and the one that puts them in place.
  it.each([1, 2, 3])(
    'never brings back the rows of a project revoked after chunk %i',
    async (after) => {
      const { disk, engine, outcome, store } = await revokedAfter(after, revokeProject);
      expect(outcome).toMatch(/access was revoked/);
      // Task 8 is of the other project: the table keeps it, as it was.
      expect(await titles(engine)).toEqual(['tasks 8']);
      expect(await tableExists(engine, STAGED_ROWS_TABLE)).toBe(false);
      expect(store.coordinator.project('tasks', asEntityId('7'))).toBeUndefined();
      const next = await booted(disk.files, SCHEMA);
      expect(next.entities).toMatchObject({
        'tasks 7': undefined,
        'tasks 8': { title: 'tasks 8' },
      });

      await store.sink.applyChanges('tasks', [{ op: 'reset' }, row('8', 4, 'allowed')]);
      expect(await titles(engine)).toEqual(['allowed']);
      await engine.close();
    }
  );

  it('never brings back the rows of a revoked workspace, or of a wiped store', async () => {
    const revoked = await revokedAfter(2, ({ coordinator, engine }) =>
      revokeWorkspace({
        coordinator,
        engine,
        schema: SCHEMA,
        scopedTables: SCOPED,
        workspaceId: WS,
      })
    );
    expect(revoked.outcome).toMatch(/access was revoked/);
    expect(await titles(revoked.engine)).toEqual([]);
    expect(await tableExists(revoked.engine, STAGED_ROWS_TABLE)).toBe(false);
    await revoked.engine.close();

    const wiped = await revokedAfter(2, ({ coordinator, engine }) =>
      wipeStore({ coordinator, engine, schema: SCHEMA })
    );
    expect(wiped.outcome).toMatch(/access was revoked/);
    for (const name of [...TABLES, STAGED_ROWS_TABLE]) {
      expect(await tableExists(wiped.engine, name)).toBe(false);
    }
    await wiped.engine.close();
  });

  it('ends the same way for a table that takes no writes', async () => {
    const { engine, store } = await arranged(LOADED);
    const columns = ['workspace_id', 'project_id', 'title', 'note'];
    const { coordinator } = store;
    const sink = createSyncBackSinks<Row>(
      createBaseTableSink(engine, [{ columns, table: 'notes' }], { chunkRows: CHUNK }),
      [{ coordinator, overlayTable: 'tasks' }]
    );
    let chunks = 0;
    await expect(
      sink.applyChanges('notes', SNAPSHOT.slice(1, -1), async () => {
        chunks += 1;
        if (chunks === 1) await revokeProject(store);
      })
    ).rejects.toThrow(/access was revoked/);
    // The first chunk had moved note 7 to the revoked project.
    expect(await titles(engine, 'notes')).toEqual(['notes 8']);
    await engine.close();
  });

  it('leaves nothing for a takeover, or for a boot whose schema the application loaded', async () => {
    const { disk, engine, store } = await arranged(LOADED);
    let staged: Files | undefined;
    await store.sink.applyChanges('tasks', SNAPSHOT, async () => {
      staged ??= disk.files;
    });
    await engine.close();
    if (staged === undefined) throw new Error('the batch had one chunk');
    for (const boot of [
      (next: PgliteEngine) => bootSchema(next, SCHEMA, 'user-2', WS, true),
      (next: PgliteEngine) => openStore(next),
    ]) {
      const next = await new Disk(staged).open();
      expect(await tableExists(next, STAGED_ROWS_TABLE)).toBe(true);
      await boot(next);
      expect(await tableExists(next, STAGED_ROWS_TABLE)).toBe(false);
      await next.close();
    }
  });
});

describe('an attempt without an answer', () => {
  it.each([
    { fails: () => Promise.reject(new Error('offline')), name: 'a submit that throws' },
    { fails: async () => ({ retryAfterMs: 1, type: 'retry' }) as const, name: 'a retry verdict' },
  ])('$name stores nothing: the row still says the write was sent', async ({ fails }) => {
    const { disk, engine, store } = await arranged({
      act: async () => {},
      async arrange({ coordinator }) {
        await coordinator.emit(edit('i1', 'mine'));
      },
      name: 'a queued write',
    });
    const received = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const coordinator = await bootCoordinator<Row, Table>({
      engine,
      entities: SCHEMA.entities,
      scheduleRetry: () => {},
      submit: {
        async submit() {
          received.resolve();
          await answer.promise;
          return fails();
        },
      },
      userId: USER,
      workspaceId: WS,
    });
    const flushing = coordinator.flush();
    await received.promise;
    let flushes = 0;
    disk.onFlush = (write) => {
      flushes += 1;
      return write();
    };
    answer.resolve();
    await flushing;

    expect(flushes).toBe(0);
    expect(coordinator.snapshot().intents.map((it) => it.status)).toEqual(['queued']);
    expect(store.coordinator.project('tasks', asEntityId('7'))?.value.title).toBe('mine');
    expect(await statuses(engine)).toEqual([['i1', 'pending', 1]]);
    await engine.close();
  });
});
