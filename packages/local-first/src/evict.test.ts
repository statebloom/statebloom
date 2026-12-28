// What a project revocation deletes: `deleteProject`, and `evictProject` over it.
//
// The property under test is confidentiality, so the assertions are per-table row counts before and
// after, with a second project seeded in every one of the same tables that must survive untouched.
// A test that only checked "some rows went" would pass against a partial eviction, which is the
// failure this primitive is shaped to prevent (see `projectEvictionOrder`).
//
// The DDL below is a minimal stand-in for five example client-store tables, carrying only the
// columns the resolution strategies name. The kernel is app-agnostic and must not import
// application code.
import { describe, expect, it, vi } from 'vitest';
import {
  asEntityId,
  asIntentId,
  asProjectId,
  asWorkspaceId,
  type ProjectId,
} from '@statebloom/core';
import { openEngine, type PgliteEngine } from './engine.js';
import { bootCoordinator } from './intent/bindings.js';
import {
  createWritePathCoordinator,
  internalsOf,
  type IntentSubmitPort,
  type WritePathCoordinator,
} from './intent/coordinator.js';
import { createLog, type ServerResult } from './intent/machine.js';
import {
  countQuarantinedIntents,
  moveLogRowsToQuarantine,
  readQuarantinedIntents,
} from './intent/quarantine.js';
import { createPgliteIntentPersistence, loadIntents } from './intent/store.js';
import { ensureIntentsTable } from './intent/table.js';
import {
  deleteProject,
  probeProject,
  projectEvictionOrder,
  type EvictedWrites,
  type EvictProjectScopedTables,
  type ProjectPivot,
} from './evict.js';

const WS = '22222222-2222-4222-8222-222222222222';
const PROJECT_EVICTED = asProjectId('33333333-3333-4333-8333-333333333333');
const PROJECT_KEPT = asProjectId('77777777-7777-4777-8777-777777777777');

const T1A = '00000001-1111-4111-8111-111111111111';
const T1B = '00000002-1111-4111-8111-111111111111';
const T2A = '00000003-1111-4111-8111-111111111111';
const T2B = '00000004-1111-4111-8111-111111111111';

const SCHEMA = `
CREATE TABLE projects (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  name text NOT NULL
);
CREATE TABLE tasks (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  title text NOT NULL
);
CREATE TABLE comments (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  body text NOT NULL
);
CREATE TABLE task_status_events (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  to_status text NOT NULL
);
CREATE TABLE task_dependencies (
  workspace_id uuid NOT NULL,
  blocker_task_id uuid NOT NULL,
  blocked_task_id uuid NOT NULL
);
`;

const ENTITIES = {
  comments: 'id',
  projects: 'id',
  task_dependencies: 'blocked_task_id',
  task_status_events: 'id',
  tasks: 'id',
};

const TASK_PIVOT: ProjectPivot = {
  idColumn: 'id',
  projectColumn: 'project_id',
  table: 'tasks',
};

/**
 * The five entries, declared in the order that would break a naive `Object.entries` loop: `tasks`
 * first, before the three tables that resolve through it. `evictProject` derives its own order, so
 * this map must behave identically to any other permutation; the fixture states the "by
 * construction" claim as data.
 */
const SCOPED_TABLES: EvictProjectScopedTables = {
  tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
  projects: { kind: 'self', idColumn: 'id' },
  comments: {
    kind: 'via-pivot',
    column: 'task_id',
    idColumn: 'id',
    pivot: TASK_PIVOT,
  },
  task_status_events: {
    kind: 'via-pivot',
    column: 'task_id',
    idColumn: 'id',
    pivot: TASK_PIVOT,
  },
  task_dependencies: {
    kind: 'pivot-endpoints',
    columns: ['blocker_task_id', 'blocked_task_id'],
    pivot: TASK_PIVOT,
  },
};

const TABLES = [
  'comments',
  'projects',
  'task_dependencies',
  'task_status_events',
  'tasks',
] as const;

async function seed(): Promise<PgliteEngine> {
  const engine = await openEngine({ dataDir: 'memory://' });
  await ensureIntentsTable(engine);
  await engine.exec(SCHEMA);
  await engine.query(
    `INSERT INTO projects (id, workspace_id, name) VALUES ($1, $3, 'Evicted'), ($2, $3, 'Kept')`,
    [PROJECT_EVICTED, PROJECT_KEPT, WS]
  );
  await engine.query(
    `INSERT INTO tasks (id, workspace_id, project_id, title) VALUES
       ($1, $5, $6, 'evicted a'), ($2, $5, $6, 'evicted b'),
       ($3, $5, $7, 'kept a'),    ($4, $5, $7, 'kept b')`,
    [T1A, T1B, T2A, T2B, WS, PROJECT_EVICTED, PROJECT_KEPT]
  );
  // One row per project in each table that resolves through a task. Without these the ordering
  // failure below cannot be observed at all.
  await engine.query(
    `INSERT INTO comments (id, workspace_id, task_id, body) VALUES
       ('0000000a-1111-4111-8111-111111111111', $1, $2, 'on the evicted project'),
       ('0000000b-1111-4111-8111-111111111111', $1, $3, 'on the kept project')`,
    [WS, T1A, T2A]
  );
  await engine.query(
    `INSERT INTO task_status_events (id, workspace_id, task_id, to_status) VALUES
       ('0000000c-1111-4111-8111-111111111111', $1, $2, 'in_progress'),
       ('0000000d-1111-4111-8111-111111111111', $1, $3, 'in_progress')`,
    [WS, T1A, T2A]
  );
  // Three edges: one wholly inside the evicted project, one wholly inside the kept project, and one
  // crossing the boundary. An edge is usable only while both endpoints are visible, so the crossing
  // edge must go: a client left holding it would hold an edge naming a task it can no longer see.
  await engine.query(
    `INSERT INTO task_dependencies (workspace_id, blocker_task_id, blocked_task_id) VALUES
       ($1, $2, $3), ($1, $4, $5), ($1, $2, $4)`,
    [WS, T1A, T1B, T2A, T2B]
  );
  return engine;
}

interface StoredWrite {
  readonly change: object;
  readonly entity: number | string;
  readonly revision?: number;
  readonly snapshot?: object;
  readonly table: string;
}

/** Store `writes` as rows of `intents`, in order, with the ids '1', '2' and so on. */
async function storeWrites(
  engine: PgliteEngine,
  writes: ReadonlyArray<StoredWrite>
): Promise<void> {
  for (const { change, entity, revision = 0, snapshot, table } of writes) {
    await engine.query(
      `INSERT INTO intents (id, entity_table, entity_id, workspace_id, change, expected_revision, audit_label, status, conflict_snapshot, ts)
       SELECT (count(*) + 1)::text, $1, $2, $3, $4::jsonb, $5, 'test', 'queued', $6::jsonb, count(*) + 1 FROM intents`,
      [
        table,
        String(entity),
        WS,
        JSON.stringify(change),
        revision,
        snapshot === undefined ? null : JSON.stringify(snapshot),
      ]
    );
  }
}

/** The part of a revocation that is on disk, with what it deleted. */
const evictProject = (
  engine: PgliteEngine,
  projectId: ProjectId,
  tables: EvictProjectScopedTables
): Promise<EvictedWrites> => engine.transaction((tx) => deleteProject(tx, projectId, tables));

/** Runs {@link evictProject} as the coordinator does, and returns what it deleted. */
async function evictFrom<V extends object, Table extends string>(
  coordinator: WritePathCoordinator<V, Table>,
  engine: PgliteEngine,
  projectId: ProjectId,
  tables: EvictProjectScopedTables
): Promise<EvictedWrites> {
  let evicted: EvictedWrites | undefined;
  await internalsOf(coordinator).evict(
    async () => (evicted = await evictProject(engine, projectId, tables))
  );
  if (evicted === undefined) throw new Error('nothing was evicted');
  return evicted;
}

/** The ids of the evicted entities, without their tables. */
const idsOf = ({ entities }: EvictedWrites): string[] => entities.map(({ id }) => id);

async function countRows(engine: PgliteEngine, table: string): Promise<number> {
  const res = await engine.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM "${table}"`
  );
  return Number(res.rows[0]?.count ?? 0);
}

async function idsLeft(engine: PgliteEngine, sql: string): Promise<string[]> {
  return (await engine.query<{ id: string }>(sql)).rows.map((row) => row.id);
}

async function counts(engine: PgliteEngine): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of TABLES) out[table] = await countRows(engine, table);
  return out;
}

describe('evictProject', () => {
  it('deletes only the named project rows, per table, and leaves the other project intact', async () => {
    const engine = await seed();
    expect(await counts(engine)).toEqual({
      comments: 2,
      projects: 2,
      task_dependencies: 3,
      task_status_events: 2,
      tasks: 4,
    });

    await evictProject(engine, PROJECT_EVICTED, SCOPED_TABLES);

    // Per-table counts after eviction. Each number is the kept project's own rows and nothing else:
    // two tasks, one comment, one status event, one wholly-internal edge, one project row. The
    // crossing edge is gone with the evicted project's task.
    expect(await counts(engine)).toEqual({
      comments: 1,
      projects: 1,
      task_dependencies: 1,
      task_status_events: 1,
      tasks: 2,
    });

    // Not merely "one row survived": the survivor is the right one in every table.
    const survivingTasks = await engine.query<{ id: string }>(`SELECT id FROM tasks ORDER BY id`);
    expect(survivingTasks.rows.map((r) => r.id)).toEqual([T2A, T2B]);
    const survivingProjects = await engine.query<{ id: string }>(`SELECT id FROM projects`);
    expect(survivingProjects.rows.map((r) => r.id)).toEqual([PROJECT_KEPT]);
    const survivingEdges = await engine.query<{
      blocked_task_id: string;
      blocker_task_id: string;
    }>(`SELECT blocker_task_id, blocked_task_id FROM task_dependencies`);
    expect(survivingEdges.rows).toEqual([{ blocker_task_id: T2A, blocked_task_id: T2B }]);

    await engine.close();
  });

  it('deletes a CROSS-BOUNDARY edge when EITHER endpoint is in the evicted project', async () => {
    const engine = await seed();
    // Evicting the other project must remove the same crossing edge, from its other endpoint.
    await evictProject(engine, PROJECT_KEPT, SCOPED_TABLES);
    const edges = await engine.query<{
      blocked_task_id: string;
      blocker_task_id: string;
    }>(`SELECT blocker_task_id, blocked_task_id FROM task_dependencies`);
    expect(edges.rows).toEqual([{ blocker_task_id: T1A, blocked_task_id: T1B }]);
    await engine.close();
  });

  it('is idempotent — a retry after a partial failure deletes nothing more', async () => {
    const engine = await seed();
    await evictProject(engine, PROJECT_EVICTED, SCOPED_TABLES);
    const after = await counts(engine);
    await evictProject(engine, PROJECT_EVICTED, SCOPED_TABLES);
    expect(await counts(engine)).toEqual(after);
    await engine.close();
  });

  it('leaves every table untouched for a project id that holds no rows', async () => {
    const engine = await seed();
    const before = await counts(engine);
    await evictProject(engine, asProjectId('99999999-9999-4999-8999-999999999999'), SCOPED_TABLES);
    expect(await counts(engine)).toEqual(before);
    await engine.close();
  });
});

// The project's writes go with its rows: a queued create (no row yet) and a queued edit in the
// evicted project are neither sent nor overlaid afterwards, and no reject names them. The intent
// log is the only copy of an unsent write's field content, so leaving it would keep the revoked
// project readable on disk and send its writes on.
describe('evictProject with names that need quoting', () => {
  const PIVOT: ProjectPivot = { idColumn: `i"d's`, projectColumn: `owner's "p"`, table: `a"b's` };
  const QUOTED: EvictProjectScopedTables = {
    [`a"b's`]: { column: PIVOT.projectColumn, idColumn: PIVOT.idColumn, kind: 'direct' },
    [`c"d`]: { column: `up"to's`, idColumn: `k"'`, kind: 'via-pivot', pivot: PIVOT },
    [`e"f`]: { columns: [`from"'`, `to"'`], kind: 'pivot-endpoints', pivot: PIVOT },
    [`p"q`]: { idColumn: `i"d's`, kind: 'self' },
  };

  it('deletes the rows and the intents of the project, and those of no other', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await ensureIntentsTable(engine);
    await engine.exec(`
      CREATE TABLE "p""q" ("i""d's" text PRIMARY KEY);
      CREATE TABLE "a""b's" ("i""d's" text PRIMARY KEY, "owner's ""p""" text);
      CREATE TABLE "c""d" ("k""'" text PRIMARY KEY, "up""to's" text);
      CREATE TABLE "e""f" ("from""'" text, "to""'" text);
      INSERT INTO "p""q" VALUES ('gone'), ('kept');
      INSERT INTO "a""b's" VALUES ('t1', 'gone'), ('t2', 'kept');
      INSERT INTO "c""d" VALUES ('c1', 't1'), ('c2', 't2');
      INSERT INTO "e""f" VALUES ('t1', 't2'), ('t2', 't2');
    `);
    const ofProject = (id: string) => ({ [PIVOT.projectColumn]: id });
    const ofPivot = (id: string) => ({ [`up"to's`]: id });
    await storeWrites(engine, [
      { change: { title: 'edit' }, entity: 't1', revision: 1, table: PIVOT.table },
      { change: { title: 'edit' }, entity: 't2', revision: 1, table: PIVOT.table },
      { change: ofProject('gone'), entity: 't3', table: PIVOT.table },
      { change: ofProject('kept'), entity: 't4', table: PIVOT.table },
      { change: ofPivot('t3'), entity: 'c3', table: `c"d` },
      { change: ofPivot('t4'), entity: 'c4', table: `c"d` },
      // The owner of a conflict is looked up by the queries of `evict-quarantine.ts`.
      {
        change: { body: 'mine' },
        entity: 'c2',
        revision: 1,
        snapshot: { revision: 2, value: ofPivot('t2') },
        table: `c"d`,
      },
    ]);

    await engine.transaction((tx) => probeProject(tx, asProjectId('gone'), QUOTED));
    await evictProject(engine, asProjectId('gone'), QUOTED);

    expect(await idsLeft(engine, `SELECT "i""d's" AS id FROM "p""q"`)).toEqual(['kept']);
    expect(await idsLeft(engine, `SELECT "i""d's" AS id FROM "a""b's"`)).toEqual(['t2']);
    expect(await idsLeft(engine, `SELECT "k""'" AS id FROM "c""d"`)).toEqual(['c2']);
    expect(await idsLeft(engine, `SELECT "from""'" AS id FROM "e""f"`)).toEqual(['t2']);
    expect(await idsLeft(engine, 'SELECT entity_id AS id FROM intents ORDER BY ts')).toEqual([
      't2',
      't4',
      'c4',
      'c2',
    ]);
    await engine.close();
  });
});

describe('evictProject and the intent log', () => {
  const T_NEW = '00000005-1111-4111-8111-111111111111'; // created offline in the evicted project
  const C_NEW = '0000000e-1111-4111-8111-111111111111'; // a comment on it, also unsynced

  interface Row {
    body?: string;
    project_id?: string;
    task_id?: string;
    title?: string;
    workspace_id?: string;
  }
  const write = (
    id: string,
    entityId: string,
    change: Row,
    expectedRevision: number,
    auditLabel = 'task.title.update'
  ) => ({
    id: asIntentId(id),
    entityTable: `${auditLabel.split('.')[0]}s`,
    entityId: asEntityId(entityId),
    change,
    expectedRevision,
    auditLabel,
    ts: 1,
  });

  it('deletes the queued create and edit of the evicted project in the same transaction; the coordinator drops them', async () => {
    const engine = await seed();
    const ws = asWorkspaceId(WS);
    const sent: string[] = [];
    const coordinator = createWritePathCoordinator<Row, string>({
      entities: ENTITIES,
      workspaceId: ws,
      persistence: createPgliteIntentPersistence<Row>(engine, ws, ENTITIES),
      submit: {
        submit: async (intent) => {
          sent.push(intent.id);
          return { type: 'reject' };
        },
      },
      initial: createLog<Row>({
        tasks: {
          [T1A]: { value: { title: 'evicted a' }, revision: 1 },
          [T1B]: { value: { title: 'evicted b' }, revision: 1 },
          [T2A]: { value: { title: 'kept a' }, revision: 1 },
        },
      }),
    });
    // Refused before the eviction, so a reject names the evicted project's task.
    await coordinator.emit(write('a0000000-0000-4000-8000-000000000001', T1B, { title: 'x' }, 1));
    await coordinator.flush();
    expect(coordinator.listRejects()).toHaveLength(1);
    sent.length = 0;

    const create = write(
      'a0000000-0000-4000-8000-000000000002',
      T_NEW,
      { workspace_id: WS, project_id: PROJECT_EVICTED, title: 'secret plan' },
      0,
      'task.create'
    );
    const comment = write(
      'a0000000-0000-4000-8000-000000000003',
      C_NEW,
      { workspace_id: WS, task_id: T_NEW, body: 'secret comment' },
      0,
      'comment.create'
    );
    const edit = write('a0000000-0000-4000-8000-000000000004', T1A, { title: 'secret' }, 1);
    const kept = write('a0000000-0000-4000-8000-000000000005', T2A, { title: 'still mine' }, 1);
    for (const spec of [create, comment, edit, kept]) await coordinator.emit(spec);

    const evicted = await evictFrom(coordinator, engine, PROJECT_EVICTED, SCOPED_TABLES);

    // The project, its tasks, the comment and status event on its task, and the two unsynced creates.
    expect(idsOf(evicted).sort()).toEqual(
      [
        PROJECT_EVICTED,
        T1A,
        T1B,
        T_NEW,
        C_NEW,
        '0000000a-1111-4111-8111-111111111111',
        '0000000c-1111-4111-8111-111111111111',
      ].sort()
    );
    // On disk: only the kept project's write is left in the log the overlay reads.
    const durable = await loadIntents<Row>(engine, ws);
    expect(durable.map((it) => it.id)).toEqual([kept.id]);
    // In memory: none of them overlays, and no reject names one.
    for (const entity of [T_NEW, C_NEW, T1A, T1B]) {
      expect(coordinator.project('tasks', asEntityId(entity))).toBeUndefined();
    }
    expect(coordinator.listRejects()).toEqual([]);
    await coordinator.flush();
    expect(sent).toEqual([kept.id]);
    await engine.close();
  });

  it('drops a write emitted with an upper-case UUID, which the uuid column returns in lower case', async () => {
    const engine = await seed();
    const ws = asWorkspaceId(WS);
    const sent: string[] = [];
    const coordinator = createWritePathCoordinator<Row, string>({
      entities: ENTITIES,
      workspaceId: ws,
      persistence: createPgliteIntentPersistence<Row>(engine, ws, ENTITIES),
      submit: {
        submit: async (intent) => {
          sent.push(intent.id);
          return { type: 'reject' };
        },
      },
    });
    const task = 'ABCDEF01-1111-4111-8111-111111111111';
    await coordinator.emit(
      write(
        'a0000000-0000-4000-8000-000000000008',
        task,
        { workspace_id: WS, project_id: PROJECT_EVICTED, title: 'secret plan' },
        0,
        'task.create'
      )
    );

    const evicted = await evictFrom(coordinator, engine, PROJECT_EVICTED, SCOPED_TABLES);
    expect(idsOf(evicted)).toContain(task.toLowerCase());

    expect(coordinator.project('tasks', asEntityId(task))).toBeUndefined();
    await coordinator.flush();
    expect(sent).toEqual([]);
    await engine.close();
  });

  it('keeps every intent when the project holds no rows and no creates', async () => {
    const engine = await seed();
    const ws = asWorkspaceId(WS);
    const persistence = createPgliteIntentPersistence<Row>(engine, ws, ENTITIES);
    await persistence.write([
      {
        op: 'insert',
        intent: {
          ...write('a0000000-0000-4000-8000-000000000006', T2A, { title: 'kept' }, 1),
          status: 'queued',
        },
      },
    ]);

    const evicted = await evictProject(
      engine,
      asProjectId('99999999-9999-4999-8999-999999999999'),
      SCOPED_TABLES
    );

    expect(evicted).toMatchObject({ entities: [], intents: [] });
    expect(await countRows(engine, 'intents')).toBe(1);
    await engine.close();
  });
});

// A task that is only a create in the log or the quarantine still decides whose the synced rows on
// it are, and a payload keeps the spelling of an id that a uuid column would have normalised.
describe('evictProject and rows on a task with no synced row', () => {
  const NEW_EVICTED = '00000021-1111-4111-8111-111111111111';
  const NEW_KEPT = '00000022-1111-4111-8111-111111111111';
  const UNKNOWN = '00000023-1111-4111-8111-111111111111';
  const ON_EVICTED = '0000002a-1111-4111-8111-111111111111';
  const ON_KEPT = '0000002b-1111-4111-8111-111111111111';
  const ON_UNKNOWN = '0000002c-1111-4111-8111-111111111111';

  const logWrite = (
    engine: PgliteEngine,
    table: string,
    entity: string,
    change: object,
    revision = 0
  ): Promise<void> => storeWrites(engine, [{ change, entity, revision, table }]);

  /** Synced comments on two unsynced tasks and an unknown one, and edges between them and T2A. */
  async function seedDependents(): Promise<PgliteEngine> {
    const engine = await seed();
    await engine.query(
      `INSERT INTO comments (id, workspace_id, task_id, body) VALUES
         ($1, $7, $4, 'secret'), ($2, $7, $5, 'mine'), ($3, $7, $6, 'whose?')`,
      [ON_EVICTED, ON_KEPT, ON_UNKNOWN, NEW_EVICTED, NEW_KEPT, UNKNOWN, WS]
    );
    await engine.query(
      `INSERT INTO task_dependencies (workspace_id, blocker_task_id, blocked_task_id) VALUES
         ($1, $2, $3), ($1, $2, $4)`,
      [WS, T2A, NEW_EVICTED, NEW_KEPT]
    );
    await logWrite(engine, 'tasks', NEW_KEPT, { project_id: PROJECT_KEPT });
    return engine;
  }

  const NEW_COMMENTS = `SELECT id::text AS id FROM comments WHERE id::text LIKE '0000002%' ORDER BY id`;
  const EDGES_OF_T2A = `SELECT blocked_task_id::text AS id FROM task_dependencies
    WHERE blocker_task_id = '${T2A}' ORDER BY blocked_task_id`;

  it.each([
    [
      'logged',
      (engine: PgliteEngine) =>
        logWrite(engine, 'tasks', NEW_EVICTED, { project_id: PROJECT_EVICTED }),
    ],
    [
      'quarantined',
      (engine: PgliteEngine) =>
        quarantine(engine, [
          {
            entity_id: NEW_EVICTED,
            expected_revision: 0,
            change: { project_id: PROJECT_EVICTED },
          },
        ]),
    ],
  ])('deletes the synced rows on a task that is only a %s create', async (_, create) => {
    const engine = await seedDependents();
    await create(engine);
    await logWrite(engine, 'comments', ON_EVICTED, { body: 'secret edit' }, 1);

    const evicted = await evictProject(engine, PROJECT_EVICTED, SCOPED_TABLES);

    expect(await idsLeft(engine, NEW_COMMENTS)).toEqual([ON_KEPT, ON_UNKNOWN]);
    expect(await idsLeft(engine, EDGES_OF_T2A)).toEqual([T2B, NEW_KEPT]);
    expect(idsOf(evicted)).toEqual(expect.arrayContaining([NEW_EVICTED, ON_EVICTED]));
    // The edit of the comment goes with it.
    expect(await idsLeft(engine, 'SELECT entity_id::text AS id FROM intents')).toEqual([NEW_KEPT]);
    await engine.close();
  });

  it('returns a synced comment that has no write of its own', async () => {
    const engine = await seedDependents();
    await quarantine(engine, [
      { entity_id: NEW_EVICTED, expected_revision: 0, change: { project_id: PROJECT_EVICTED } },
    ]);
    const evicted = await evictProject(engine, PROJECT_EVICTED, SCOPED_TABLES);
    expect(idsOf(evicted)).toContain(ON_EVICTED);
    await engine.close();
  });

  it('keeps the rows on a task created in the project whose synced row is in another', async () => {
    const engine = await seed();
    await logWrite(engine, 'tasks', T2A, { project_id: PROJECT_EVICTED });
    await logWrite(engine, 'comments', ON_KEPT, { task_id: T2A, body: 'mine' });
    await evictProject(engine, PROJECT_EVICTED, SCOPED_TABLES);
    expect(await countRows(engine, 'comments')).toBe(1);
    expect(await countRows(engine, 'task_status_events')).toBe(1);
    expect(
      await idsLeft(engine, 'SELECT entity_id::text AS id FROM intents ORDER BY entity_id')
    ).toEqual([T2A, ON_KEPT]);
    await engine.close();
  });

  it('keeps the writes of a task that moved out of the project while its create is in the log', async () => {
    const engine = await seed();
    // A table whose entry reads the same project column, so the task's create matches it too.
    await engine.exec('CREATE TABLE milestones (id uuid PRIMARY KEY, project_id uuid NOT NULL);');
    await logWrite(engine, 'tasks', T2A, { project_id: PROJECT_EVICTED, title: 'before the move' });
    await logWrite(engine, 'tasks', T2A, { title: 'mine' }, 2);
    await logWrite(engine, 'tasks', NEW_EVICTED, { project_id: PROJECT_EVICTED });

    const evicted = await evictProject(engine, PROJECT_EVICTED, {
      ...SCOPED_TABLES,
      milestones: { kind: 'direct', column: 'project_id', idColumn: 'id' },
    });

    expect(idsOf(evicted)).not.toContain(T2A);
    expect(idsOf(evicted)).toContain(NEW_EVICTED);
    expect(await idsLeft(engine, 'SELECT entity_id::text AS id FROM intents')).toEqual([T2A, T2A]);
    await engine.close();
  });

  const compact = (id: string): string => id.replaceAll('-', '');
  it.each([
    ['upper case', (id: string) => id.toUpperCase()],
    ['no hyphens', compact],
    ['braces', (id: string) => `{${id}}`],
  ])('matches a create and an eviction that spell a UUID differently: %s', async (_, spell) => {
    const project = 'abcdef00-3333-4333-8333-333333333333';
    const task = 'abcdef01-1111-4111-8111-111111111111';
    const comment = 'abcdef02-1111-4111-8111-111111111111';
    for (const [logged, evicted] of [
      [spell(project), project],
      [project, spell(project)],
    ] as const) {
      const engine = await seed();
      await logWrite(engine, 'projects', project, { name: 'secret' });
      await logWrite(engine, 'tasks', task, { project_id: logged });
      await logWrite(engine, 'comments', comment, { task_id: spell(task) });
      await logWrite(engine, 'tasks', NEW_KEPT, { project_id: spell(PROJECT_KEPT) });
      await evictProject(engine, asProjectId(evicted), SCOPED_TABLES);
      expect(await idsLeft(engine, 'SELECT entity_id::text AS id FROM intents')).toEqual([
        NEW_KEPT,
      ]);
      await engine.close();
    }
  });

  it('evicts an unsynced create whose id, not a UUID, is that of a row in another table', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await ensureIntentsTable(engine);
    await engine.exec(`
      CREATE TABLE tasks (id integer PRIMARY KEY, project_id integer NOT NULL);
      CREATE TABLE comments (id integer PRIMARY KEY, task_id integer NOT NULL);
      INSERT INTO tasks VALUES (70, 7), (5, 8);
    `);
    await storeWrites(engine, [
      { table: 'comments', entity: 5, change: { task_id: 70, body: 'secret' } },
    ]);
    const evicted = await evictProject(engine, asProjectId('7'), {
      tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
      comments: { kind: 'via-pivot', column: 'task_id', idColumn: 'id', pivot: TASK_PIVOT },
    });
    expect(idsOf(evicted).sort()).toEqual(['5', '70']);
    expect(await countRows(engine, 'intents')).toBe(0);
    // Task 5, of the other project, stays.
    expect(await idsLeft(engine, 'SELECT id::text AS id FROM tasks')).toEqual(['5']);
    await engine.close();
  });

  it('matches ids in text columns: a UUID in any spelling, any other id by exact case', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await ensureIntentsTable(engine);
    await engine.exec(`
      CREATE TABLE tasks (id text PRIMARY KEY, project_id text NOT NULL);
      INSERT INTO tasks VALUES ('t1', 'aB'), ('t2', 'Ab'), ('${T1A}', '${PROJECT_EVICTED}');
    `);
    await storeWrites(engine, [
      { table: 'tasks', entity: 'n1', change: { project_id: 'aB' } },
      { table: 'tasks', entity: 'n2', change: { project_id: 'Ab' } },
      { table: 'tasks', entity: T1A.toUpperCase(), change: { title: 'secret edit' }, revision: 1 },
    ]);
    const tables: EvictProjectScopedTables = {
      tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
    };
    const evicted = await evictProject(engine, asProjectId('aB'), tables);
    expect(idsOf(evicted).sort()).toEqual(['n1', 't1']);
    // The entity comes back as the log spells it, which is what the coordinator matches.
    const respelt = await evictProject(engine, asProjectId(compact(PROJECT_EVICTED)), tables);
    expect(idsOf(respelt)).toContain(T1A.toUpperCase());
    expect(await idsLeft(engine, 'SELECT id FROM tasks')).toEqual(['t2']);
    expect(await idsLeft(engine, 'SELECT entity_id AS id FROM intents')).toEqual(['n2']);
    await engine.close();
  });
});

/**
 * Quarantine `rows` as they are: `to_jsonb` of whatever an `intents` table once held. A row is a
 * write to `tasks` unless it says otherwise.
 */
async function quarantine(
  engine: PgliteEngine,
  rows: ReadonlyArray<Record<string, unknown>>
): Promise<void> {
  await moveLogRowsToQuarantine(engine, []); // creates the table
  for (const row of rows) {
    await engine.query(
      `INSERT INTO statebloom_intent_quarantine (intent, reason, quarantined_at)
       VALUES ($1::jsonb, 'status (invalid_value)', 1)`,
      [JSON.stringify({ entity_table: 'tasks', ...row })]
    );
  }
}

describe('evictProject and the intent quarantine', () => {
  const X1 = '00000011-1111-4111-8111-111111111111'; // entities with no synced row
  const X2 = '00000012-1111-4111-8111-111111111111';
  const X3 = '00000013-1111-4111-8111-111111111111';
  const COMMENT_KEPT = '0000000b-1111-4111-8111-111111111111';

  /** The `label`s of the quarantined rows left after evicting `PROJECT_EVICTED`. */
  async function leftAfterEviction(
    engine: PgliteEngine,
    rows: ReadonlyArray<Record<string, unknown>>,
    tables = SCOPED_TABLES
  ): Promise<unknown[]> {
    await quarantine(engine, rows);
    await evictProject(engine, PROJECT_EVICTED, tables);
    const left = (await readQuarantinedIntents(engine)).map((entry) => entry.intent['label']);
    await engine.close();
    return left;
  }

  it('deletes the rows naming the project or one of its entities, whatever else they name', async () => {
    const left = await leftAfterEviction(await seed(), [
      { label: 'edit of its task', entity_id: T1A, change: { title: 'secret' } },
      {
        label: 'edit of the project',
        entity_table: 'projects',
        entity_id: PROJECT_EVICTED,
        change: { name: 'secret' },
      },
      { label: 'create in it', entity_id: X1, change: { project_id: PROJECT_EVICTED } },
      {
        label: 'upper-case id',
        entity_id: X2,
        change: { project_id: PROJECT_EVICTED.toUpperCase() },
      },
      {
        label: 'comment on its task',
        entity_table: 'comments',
        entity_id: X3,
        change: { task_id: T1A },
      },
      { label: 'move out of it', entity_id: T1A, change: { project_id: PROJECT_KEPT } },
      { label: 'move into it', entity_id: T2A, change: { project_id: PROJECT_EVICTED } },
      { label: 'undeclared column', entity_id: T2A, change: { related_task: T1B } },
      {
        label: 'server row in it',
        entity_id: T2A,
        change: { title: 'x' },
        conflict_snapshot: { revision: 2, value: { project_id: PROJECT_EVICTED } },
      },
      {
        label: 'crossing edge',
        entity_table: 'task_dependencies',
        entity_id: X3,
        change: { blocker_task_id: T1A, blocked_task_id: T2A },
      },
      { label: 'kept', entity_id: T2B, change: { title: 'mine' } },
    ]);
    // The kept edit of T2B shows that the move of T2A did not take the kept project's rows along.
    expect(left).toEqual(['kept']);
  });

  it('keeps the rows attributable to another project, by entity, project column or pivot key', async () => {
    const engine = await seed();
    // An unsynced task and comment of the kept project, still in the log.
    await storeWrites(engine, [
      { table: 'tasks', entity: X1, change: { project_id: PROJECT_KEPT, title: 'new' } },
      { table: 'comments', entity: X2, change: { task_id: X1, body: 'new' } },
    ]);
    const rows = [
      { label: 'edit of a task', entity_id: T2A, change: { title: 'mine' } },
      {
        label: 'edit of a comment',
        entity_table: 'comments',
        entity_id: COMMENT_KEPT,
        change: { body: 'mine' },
      },
      {
        label: 'edit of a project',
        entity_table: 'projects',
        entity_id: PROJECT_KEPT,
        change: { name: 'mine' },
      },
      { label: 'edit with a malformed change', entity_id: T2B, change: 'not an object' },
      { label: 'edit of a logged task', entity_id: X1, change: { title: 'mine' } },
      {
        label: 'edit of a logged comment',
        entity_table: 'comments',
        entity_id: X2,
        change: { body: 'mine' },
      },
      { label: 'create, no entity', change: { project_id: PROJECT_KEPT } },
      {
        label: 'quarantined create',
        entity_table: 'comments',
        entity_id: X3,
        change: { task_id: T2A, body: 'mine' },
      },
      {
        label: 'edit of that create',
        entity_table: 'comments',
        entity_id: X3,
        change: { body: 'mine too' },
      },
      {
        label: 'edge',
        entity_table: 'task_dependencies',
        change: { blocker_task_id: T2A, blocked_task_id: T2B },
      },
    ];
    expect(await leftAfterEviction(engine, rows)).toEqual(rows.map((row) => row.label));
  });

  it('attributes an edit through the pivot when the pivot table names no idColumn', async () => {
    const left = await leftAfterEviction(
      await seed(),
      [
        { label: 'evicted', entity_id: T1A, change: { related_task: T2A } },
        { label: 'kept', entity_id: T2A, change: { title: 'mine' } },
      ],
      { ...SCOPED_TABLES, tasks: { kind: 'direct', column: 'project_id', idColumn: null } }
    );
    expect(left).toEqual(['kept']);
  });

  it('deletes the rows it cannot attribute to any project, malformed ones without throwing', async () => {
    const left = await leftAfterEviction(await seed(), [
      { label: 'unknown entity', entity_id: X1, change: { title: 'whose?' } },
      {
        label: 'comment on an unknown task',
        entity_table: 'comments',
        entity_id: X2,
        change: { task_id: X3 },
      },
      {
        label: 'edge with an unknown end',
        entity_table: 'task_dependencies',
        change: { blocker_task_id: T2A, blocked_task_id: X3 },
      },
      { label: 'nothing' },
      { label: 'nulls', entity_id: null, change: null, conflict_snapshot: null },
      { label: 'not a uuid', entity_id: 'not-a-uuid', change: ['project_id', PROJECT_KEPT] },
      { label: 'wrong types', entity_id: { id: T2A }, change: { project_id: 7, task_id: [T2A] } },
      { label: 'no table', entity_table: null, entity_id: T2A, change: { title: 'whose?' } },
      { label: 'empty ids', entity_id: '', change: { project_id: '' }, conflict_snapshot: 'x' },
      { label: 'kept', entity_id: T2A, change: { title: 'mine' } },
    ]);
    expect(left).toEqual(['kept']);
  });

  it('evicts the logged writes that only a quarantined create ties to the project', async () => {
    const engine = await seed();
    const ws = asWorkspaceId(WS);
    const sent: string[] = [];
    const coordinator = createWritePathCoordinator<Record<string, string>, string>({
      entities: ENTITIES,
      workspaceId: ws,
      persistence: createPgliteIntentPersistence(engine, ws, ENTITIES),
      submit: {
        submit: async (intent) => {
          sent.push(intent.auditLabel);
          return { type: 'reject' };
        },
      },
    });
    const emit = (n: number, entityId: string, revision: number, label: string, change: object) =>
      coordinator.emit({
        id: asIntentId(`a0000000-0000-4000-8000-00000000001${n}`),
        entityTable: `${label.split('.')[0]}s`,
        entityId: asEntityId(entityId),
        change: { ...change },
        expectedRevision: revision,
        auditLabel: label,
        ts: n,
      });
    const KEPT_TASK = '00000014-1111-4111-8111-111111111111';
    const KEPT_COMMENT = '00000015-1111-4111-8111-111111111111';
    await emit(1, X1, 1, 'task.title.update', { title: 'secret' });
    await emit(2, X2, 0, 'comment.evicted.create', { task_id: X1, body: 'secret' });
    await emit(3, KEPT_TASK, 0, 'task.create', { project_id: PROJECT_KEPT });
    await emit(4, KEPT_COMMENT, 0, 'comment.create', { task_id: KEPT_TASK, body: 'mine' });
    await quarantine(engine, [
      { entity_id: X1, expected_revision: 0, change: { project_id: PROJECT_EVICTED } },
      // Not a value of the uuid column `intents.entity_id`: must not fail the delete.
      { entity_id: 'not-a-uuid', change: { project_id: PROJECT_EVICTED } },
      // A move that was never sent leaves the kept task, and the comment on it, where they were.
      { entity_id: KEPT_TASK, expected_revision: 1, change: { project_id: PROJECT_EVICTED } },
    ]);

    const evicted = await evictFrom(coordinator, engine, PROJECT_EVICTED, SCOPED_TABLES);
    expect(idsOf(evicted)).toEqual(expect.arrayContaining([X1, X2]));
    expect(idsOf(evicted)).not.toContain(KEPT_TASK);
    const labels = (await loadIntents(engine, ws)).map((it) => it.auditLabel);
    expect(labels).toEqual(['task.create', 'comment.create']);
    await coordinator.flush();
    expect(sent).toEqual(['task.create', 'comment.create']);
    await engine.close();
  });

  it('resolves a synced comment through a task that is only a logged create', async () => {
    const ON_KEPT = '0000001a-1111-4111-8111-111111111111';
    const ON_EVICTED = '0000001b-1111-4111-8111-111111111111';
    const engine = await seed();
    await engine.query(
      `INSERT INTO comments (id, workspace_id, task_id, body) VALUES ($1, $5, $3, 'a'), ($2, $5, $4, 'b')`,
      [ON_KEPT, ON_EVICTED, X1, X2, WS]
    );
    await storeWrites(engine, [
      { table: 'tasks', entity: X1, change: { project_id: PROJECT_KEPT } },
      { table: 'tasks', entity: X2, change: { project_id: PROJECT_EVICTED } },
    ]);
    const left = await leftAfterEviction(engine, [
      { label: 'kept', entity_table: 'comments', entity_id: ON_KEPT, change: { body: 'mine' } },
      {
        label: 'evicted',
        entity_table: 'comments',
        entity_id: ON_EVICTED,
        change: { body: 'secret' },
      },
    ]);
    expect(left).toEqual(['kept']);
  });

  it('reads another spelling of a UUID as the same id', async () => {
    const compact = (id: string): string => id.replaceAll('-', '');
    const left = await leftAfterEviction(await seed(), [
      { label: 'compact', entity_id: T2A, change: { project_id: compact(PROJECT_EVICTED) } },
      { label: 'braces', entity_id: X1, change: { project_id: `{${PROJECT_EVICTED}}` } },
      { label: 'compact entity', entity_id: compact(T1A), change: { project_id: PROJECT_KEPT } },
      { label: 'not ids', entity_id: '{-}', change: { task_id: '{', title: '}{' } },
      { label: 'kept', entity_id: `{${compact(T2A).toUpperCase()}}`, change: { title: 'mine' } },
    ]);
    expect(left).toEqual(['kept']);
  });

  it('does not take a revision, a timestamp or a count for an integer id', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await ensureIntentsTable(engine);
    await engine.exec(`
      CREATE TABLE projects (id integer PRIMARY KEY);
      CREATE TABLE tasks (id integer PRIMARY KEY, project_id integer NOT NULL);
      INSERT INTO projects VALUES (7), (8);
      INSERT INTO tasks VALUES (70, 7), (80, 8);
    `);
    await quarantine(engine, [
      {
        label: 'kept: bookkeeping',
        id: 7,
        workspace_id: 7,
        entity_id: '80',
        expected_revision: 7,
        server_revision: 70,
        ts: 7,
        change: { title: 'mine' },
      },
      { label: 'kept: a count', entity_id: '80', change: { priority: 7, estimate: '70' } },
      { label: 'kept: create', entity_id: '81', change: { project_id: 8 } },
      { label: 'edit of its task', entity_id: '70', change: { title: 'secret' } },
      { label: 'create in it', entity_id: '71', change: { project_id: 7 } },
      { label: 'create in no known project', entity_id: '91', change: { project_id: 9 } },
    ]);
    await evictProject(engine, asProjectId('7'), {
      projects: { kind: 'self', idColumn: 'id' },
      tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
    });
    const left = (await readQuarantinedIntents(engine)).map((entry) => entry.intent['label']);
    expect(left).toEqual(['kept: bookkeeping', 'kept: a count', 'kept: create']);
    await engine.close();
  });

  describe('with ids that are unique only per table', () => {
    const tables: EvictProjectScopedTables = {
      tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
      comments: { kind: 'via-pivot', column: 'task_id', idColumn: 'id', pivot: TASK_PIVOT },
    };

    /** Task 70 is in project 7, tasks 5 and 80 in project 8, as is comment 6. */
    async function seedIntegerIds(): Promise<PgliteEngine> {
      const engine = await openEngine({ dataDir: 'memory://' });
      await ensureIntentsTable(engine);
      await engine.exec(`
        CREATE TABLE tasks (id integer PRIMARY KEY, project_id integer NOT NULL);
        CREATE TABLE comments (id integer PRIMARY KEY, task_id integer NOT NULL);
        INSERT INTO tasks VALUES (70, 7), (5, 8), (80, 8);
        INSERT INTO comments VALUES (6, 80);
      `);
      return engine;
    }

    const logged = async (engine: PgliteEngine): Promise<unknown[]> =>
      (
        await engine.query<{ label: string }>(
          `SELECT change->>'label' AS label FROM intents ORDER BY id`
        )
      ).rows.map((row) => row.label);

    it("evicts the logged edits of a quarantined create whose id is another table's row", async () => {
      const engine = await seedIntegerIds();
      await storeWrites(engine, [
        { table: 'comments', entity: 5, change: { label: 'edit of comment 5' }, revision: 1 },
        { table: 'tasks', entity: 80, change: { label: 'kept' }, revision: 1 },
      ]);
      await quarantine(engine, [
        {
          label: 'comment 5',
          entity_table: 'comments',
          entity_id: '5',
          expected_revision: 0,
          change: { task_id: 70 },
        },
      ]);
      const evicted = await evictProject(engine, asProjectId('7'), tables);
      expect(idsOf(evicted).sort()).toEqual(['5', '70']);
      expect(await logged(engine)).toEqual(['kept']);
      expect(await countQuarantinedIntents(engine)).toBe(0);
      // Task 5, of the other project, stays.
      expect(await idsLeft(engine, 'SELECT id::text AS id FROM tasks')).toEqual(['5', '80']);
      await engine.close();
    });

    it("evicts what depends on a quarantined task whose id is another project's comment", async () => {
      const engine = await seedIntegerIds();
      await storeWrites(engine, [
        { table: 'comments', entity: 11, change: { label: 'comment on task 6', task_id: 6 } },
        { table: 'comments', entity: 12, change: { label: 'kept', task_id: 80 } },
      ]);
      await quarantine(engine, [
        { label: 'task 6', entity_id: '6', expected_revision: 0, change: { project_id: 7 } },
        {
          label: 'comment 13',
          entity_table: 'comments',
          entity_id: '13',
          expected_revision: 0,
          change: { task_id: 6 },
        },
        {
          label: 'kept',
          entity_table: 'comments',
          entity_id: '14',
          expected_revision: 0,
          change: { task_id: 80 },
        },
      ]);
      expect(idsOf(await evictProject(engine, asProjectId('7'), tables))).toContain('11');
      expect(await logged(engine)).toEqual(['kept']);
      expect((await readQuarantinedIntents(engine)).map((it) => it.intent['label'])).toEqual([
        'kept',
      ]);
      expect(await idsLeft(engine, 'SELECT id::text AS id FROM comments')).toEqual(['6']);
      await engine.close();
    });

    it("keeps the writes on another project's task whose id a quarantined comment has", async () => {
      const engine = await seedIntegerIds();
      await storeWrites(engine, [
        { table: 'comments', entity: 12, change: { label: 'comment on task 5', task_id: 5 } },
      ]);
      await quarantine(engine, [
        {
          label: 'comment 5',
          entity_table: 'comments',
          entity_id: '5',
          expected_revision: 0,
          change: { task_id: 70 },
        },
        {
          label: 'on task 5',
          entity_table: 'comments',
          entity_id: '13',
          expected_revision: 0,
          change: { task_id: 5 },
        },
      ]);
      await evictProject(engine, asProjectId('7'), tables);
      expect(await logged(engine)).toEqual(['comment on task 5']);
      expect((await readQuarantinedIntents(engine)).map((it) => it.intent['label'])).toEqual([
        'on task 5',
      ]);
      await engine.close();
    });

    it("keeps what depends on another project's unsynced task whose id a quarantined comment has", async () => {
      const engine = await seedIntegerIds();
      await engine.exec(`
        INSERT INTO comments VALUES (21, 5);
        DELETE FROM tasks WHERE id = 5;
      `);
      await storeWrites(engine, [
        { table: 'tasks', entity: 5, change: { label: 'task 5', project_id: 8 } },
        { table: 'comments', entity: 12, change: { label: 'comment on task 5', task_id: 5 } },
        { table: 'comments', entity: 21, change: { label: 'edit of comment 21' }, revision: 1 },
      ]);
      await quarantine(engine, [
        {
          label: 'comment 5',
          entity_table: 'comments',
          entity_id: '5',
          expected_revision: 0,
          change: { task_id: 70 },
        },
        {
          label: 'on task 5',
          entity_table: 'comments',
          entity_id: '13',
          expected_revision: 0,
          change: { task_id: 5 },
        },
      ]);
      await evictProject(engine, asProjectId('7'), tables);
      expect((await idsLeft(engine, 'SELECT id::text AS id FROM comments')).sort()).toEqual([
        '21',
        '6',
      ]);
      expect(await logged(engine)).toEqual(['task 5', 'comment on task 5', 'edit of comment 21']);
      expect((await readQuarantinedIntents(engine)).map((it) => it.intent['label'])).toEqual([
        'on task 5',
      ]);
      await engine.close();
    });

    it('evicts the synced rows on a quarantined task that has no logged write', async () => {
      const engine = await seedIntegerIds();
      await engine.exec('INSERT INTO comments VALUES (21, 9);');
      await quarantine(engine, [
        { label: 'task 9', entity_id: '9', expected_revision: 0, change: { project_id: 7 } },
      ]);
      expect(idsOf(await evictProject(engine, asProjectId('7'), tables))).toContain('21');
      expect(await idsLeft(engine, 'SELECT id::text AS id FROM comments')).toEqual(['6']);
      await engine.close();
    });

    it('judges a conflict by its declared columns, not by a count that equals a project id', async () => {
      const engine = await seedIntegerIds();
      const conflicted = (
        table: string,
        entity: number,
        label: string,
        value: Record<string, unknown>
      ): StoredWrite => ({ change: { label }, entity, revision: 1, snapshot: { value }, table });
      await storeWrites(engine, [
        conflicted('tasks', 80, 'kept: its row', { id: 80, project_id: 8, priority: 7 }),
        conflicted('tasks', 91, 'kept: no row', { id: 91, project_id: 8 }),
        conflicted('tasks', 80, 'moved into it', { id: 80, project_id: 7 }),
        conflicted('comments', 6, 'on its task', { id: 6, task_id: 70 }),
        { table: 'tasks', entity: 80, change: { label: 'kept: an edit' }, revision: 1 },
      ]);
      const evicted = await evictProject(engine, asProjectId('7'), tables);
      const { intents, namesProject } = evicted;
      expect(await logged(engine)).toEqual(['kept: its row', 'kept: no row', 'kept: an edit']);
      expect(evicted.entities).toEqual([{ id: '70', table: 'tasks' }]);
      expect(intents).toEqual(['3', '4']);
      // A row that arrives now is judged alike, although nothing here is of the project any more.
      const named = (table: string, rows: unknown[]) => rows.map((row) => namesProject(row, table));
      expect(named('tasks', [{ project_id: 7 }])).toEqual([true]);
      expect(named('comments', [{ task_id: 70 }, { task_id: 7 }])).toEqual([true, false]);
      expect(named('tasks', [{ project_id: 8, priority: 7 }, { estimate: 70 }, null])).toEqual([
        false,
        false,
        false,
      ]);
      await engine.close();
    });

    it("keeps the writes of another project whose ids equal those of the revoked project's rows", async () => {
      const engine = await seedIntegerIds();
      // Project 7 has task 8, project 8 has comment 70: the ids of another table's row, or of
      // another project, in each case.
      await engine.exec(`
        CREATE TABLE projects (id integer PRIMARY KEY);
        INSERT INTO projects VALUES (7), (8);
        INSERT INTO tasks VALUES (8, 7);
        INSERT INTO comments VALUES (70, 80);
      `);
      const conflicted = (label: string, table: string, entity: number, value: object) => ({
        change: { label },
        entity,
        revision: 1,
        snapshot: { value },
        table,
      });
      await storeWrites(engine, [
        conflicted('conflict in project 8', 'tasks', 80, { id: 80, project_id: 8 }),
        conflicted('conflict on comment 70', 'comments', 70, { id: 70, task_id: 80 }),
        conflicted('gone: task 8 of project 7', 'comments', 71, { id: 71, task_id: 8 }),
        { change: { label: 'edit of comment 70' }, entity: 70, revision: 1, table: 'comments' },
        { change: { label: 'edit of project 8' }, entity: 8, revision: 1, table: 'projects' },
        { change: { label: 'gone: edit of task 8' }, entity: 8, revision: 1, table: 'tasks' },
      ]);
      await quarantine(engine, [
        { entity_table: 'tasks', entity_id: '81', change: { label: 'create in 8', project_id: 8 } },
        { entity_table: 'comments', entity_id: '70', change: { label: 'comment 70' } },
        { entity_table: 'tasks', entity_id: '70', change: { label: 'gone: task 70' } },
      ]);

      const { namesProject } = await evictProject(engine, asProjectId('7'), {
        ...tables,
        projects: { kind: 'self', idColumn: 'id' },
      });

      expect(await logged(engine)).toEqual([
        'conflict in project 8',
        'conflict on comment 70',
        'edit of comment 70',
        'edit of project 8',
      ]);
      const left = (await readQuarantinedIntents(engine)).map((it) => it.intent['change']);
      expect(left).toMatchObject([{ label: 'create in 8' }, { label: 'comment 70' }]);
      // The answer to a write that was on the wire is judged alike.
      expect(namesProject({ id: 80, project_id: 8 }, 'tasks')).toBe(false);
      expect(namesProject({ id: 71, task_id: 8 }, 'comments')).toBe(true);
      await engine.close();
    });

    it('drops from memory only the writes of the evicted table', async () => {
      const engine = await seedIntegerIds();
      await engine.exec('INSERT INTO comments VALUES (70, 80);');
      await storeWrites(engine, [
        { change: { label: 'edit of task 70' }, entity: 70, revision: 1, table: 'tasks' },
        { change: { label: 'edit of comment 70' }, entity: 70, revision: 1, table: 'comments' },
      ]);
      const coordinator = await bootCoordinator<Record<string, unknown>, string>({
        engine,
        entities: { comments: 'id', tasks: 'id' },
        submit: { submit: async () => ({ type: 'reject' }) },
        userId: 'user-a',
        workspaceId: asWorkspaceId(WS),
      });

      await evictFrom(coordinator, engine, asProjectId('7'), tables);

      const left = coordinator.snapshot().intents.map((it) => it.change['label']);
      expect(left).toEqual(['edit of comment 70']);
      expect(await logged(engine)).toEqual(left);
      await engine.close();
    });

    it('tells ids that differ only in case apart', async () => {
      const engine = await openEngine({ dataDir: 'memory://' });
      await ensureIntentsTable(engine);
      await engine.exec(`
        CREATE TABLE tasks (id text PRIMARY KEY, project_id text NOT NULL);
        INSERT INTO tasks VALUES ('t1', 'Ab');
      `);
      await storeWrites(engine, [
        { table: 'tasks', entity: 't1', change: { label: 'kept' }, revision: 1 },
        { table: 'tasks', entity: 'T1', change: { label: 'edit of T1' }, revision: 1 },
      ]);
      await quarantine(engine, [
        { label: 'T1', entity_id: 'T1', expected_revision: 0, change: { project_id: 'aB' } },
        { label: 'kept', entity_id: 't2', expected_revision: 0, change: { project_id: 'Ab' } },
      ]);
      await evictProject(engine, asProjectId('aB'), {
        tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
      });
      expect(await logged(engine)).toEqual(['kept']);
      expect((await readQuarantinedIntents(engine)).map((it) => it.intent['label'])).toEqual([
        'kept',
      ]);
      await engine.close();
    });
  });

  it('rolls the purge back with the rest of a failed eviction', async () => {
    const engine = await seed();
    await quarantine(engine, [{ entity_id: T1A, change: { title: 'secret' } }]);
    // Deleting the project fails after the quarantine purge.
    await engine.exec(`CREATE TABLE pins (project_id uuid NOT NULL REFERENCES projects (id));`);
    await engine.query(`INSERT INTO pins (project_id) VALUES ($1)`, [PROJECT_EVICTED]);
    await expect(evictProject(engine, PROJECT_EVICTED, SCOPED_TABLES)).rejects.toThrow();
    expect(await countQuarantinedIntents(engine)).toBe(1);
    expect(await countRows(engine, 'comments')).toBe(2);
    await engine.close();
  });

  it('evicts a store that never quarantined anything', async () => {
    const engine = await seed();
    await evictProject(engine, PROJECT_EVICTED, SCOPED_TABLES);
    expect(await countRows(engine, 'tasks')).toBe(2);
    expect(await readQuarantinedIntents(engine)).toEqual([]);
    await engine.close();
  });
});

// A conflict keeps the server's row in `conflict_snapshot`. The row names the project it is in, which
// may be another than the one the local row names, or the only one left once the feed deleted that row.
describe('evictProject and the conflicts of the project', () => {
  type Value = Record<string, unknown>;
  const GONE = '00000031-1111-4111-8111-111111111111'; // an entity with no row here
  const UNKNOWN = '00000032-1111-4111-8111-111111111111'; // a task nothing here ties to a project
  const COMMENT_EVICTED = '0000000a-1111-4111-8111-111111111111';
  const COMMENT_KEPT = '0000000b-1111-4111-8111-111111111111';
  const ws = asWorkspaceId(WS);

  const boot = (engine: PgliteEngine, submit: IntentSubmitPort<Value>['submit']) =>
    bootCoordinator<Value, string>({
      engine,
      entities: ENTITIES,
      submit: { submit },
      userId: 'user-a',
      workspaceId: ws,
    });
  const silent = () => new Promise<never>(() => {});
  const conflict = (currentValue: Value): ServerResult<Value> => ({
    type: 'conflict',
    currentRevision: 5,
    currentValue,
  });
  const edit = (
    n: number,
    entityId: string,
    change: Value = { title: 'mine' },
    entityTable = entityId === COMMENT_EVICTED || entityId === COMMENT_KEPT ? 'comments' : 'tasks'
  ) => ({
    id: asIntentId(`b0000000-0000-4000-8000-00000000000${n}`),
    entityTable,
    entityId: asEntityId(entityId),
    change,
    expectedRevision: 1,
    auditLabel: 'task.title.update',
    ts: n,
  });
  const stored = async (engine: PgliteEngine) =>
    (
      await engine.query<{ snapshot: unknown; title: unknown }>(
        `SELECT conflict_snapshot AS snapshot, change->>'title' AS title FROM intents ORDER BY ts`
      )
    ).rows;
  const revoke = (engine: PgliteEngine, coordinator: WritePathCoordinator<Value>) =>
    evictFrom(coordinator, engine, PROJECT_EVICTED, SCOPED_TABLES);

  const EDGE = { blocker_task_id: T1B, blocked_task_id: T2B };
  const OF_THE_PROJECT: ReadonlyArray<readonly [string, string, Value]> = [
    ['direct, no row', GONE, { id: GONE, project_id: PROJECT_EVICTED }],
    ['direct, a row in it', T1A, { id: T1A, project_id: PROJECT_EVICTED }],
    ['direct, a row in another project', T2A, { id: T2A, project_id: PROJECT_EVICTED }],
    ['direct, another spelling', T2A, { project_id: PROJECT_EVICTED.toUpperCase() }],
    ['via-pivot, no row', GONE, { id: GONE, task_id: T1A }],
    ['via-pivot, a row in it', COMMENT_EVICTED, { id: COMMENT_EVICTED, task_id: T1A }],
    ['via-pivot, a row in another project', COMMENT_KEPT, { id: COMMENT_KEPT, task_id: T1A }],
    ['pivot-endpoints, no row', GONE, { id: GONE, ...EDGE }],
    ['pivot-endpoints, a row', GONE, { blocker_task_id: T1A, blocked_task_id: T1B }],
  ];
  const UNATTRIBUTABLE: ReadonlyArray<readonly [string, string, Value]> = [
    ['a comment whose task is not here', GONE, { id: GONE, task_id: UNKNOWN }],
    ['a value that names no project', GONE, { id: GONE, title: 'whose?' }],
  ];

  it.each([...OF_THE_PROJECT, ...UNATTRIBUTABLE])(
    'leaves nothing of a stored conflict: %s',
    async (_, entity, value) => {
      const engine = await seed();
      const coordinator = await boot(engine, async () => conflict({ ...value, title: 'secret' }));
      await coordinator.emit(edit(1, entity));
      await coordinator.flush();
      expect(coordinator.listConflicts()).toHaveLength(1);

      await revoke(engine, coordinator);

      expect(coordinator.listConflicts()).toEqual([]);
      expect(coordinator.snapshot().intents).toEqual([]);
      expect(await stored(engine)).toEqual([]);
      const next = await boot(engine, silent);
      expect(next.listConflicts()).toEqual([]);
      expect(next.snapshot().intents).toEqual([]);
      await engine.close();
    }
  );

  it.each(OF_THE_PROJECT.filter(([, entity]) => entity !== T1A && entity !== COMMENT_EVICTED))(
    'stores a conflict answered after the eviction without its snapshot: %s',
    async (_, entity, value) => {
      const engine = await seed();
      const { promise: answered, resolve: answer } = Promise.withResolvers<ServerResult<Value>>();
      const submit = vi.fn(() => answered);
      const coordinator = await boot(engine, submit);
      await coordinator.emit(edit(1, entity));
      const flushed = coordinator.flush();
      await vi.waitFor(() => expect(submit).toHaveBeenCalled());

      await revoke(engine, coordinator);
      answer(conflict({ ...value, title: 'secret' }));
      await flushed;

      const next = await boot(engine, silent);
      for (const it of [coordinator, next]) {
        expect(it.listConflicts()).toEqual([]);
        // The user still learns that the write did not go through.
        expect(it.listRejects()).toMatchObject([{ change: { title: 'mine' }, reason: 'refused' }]);
      }
      expect(await stored(engine)).toEqual([{ snapshot: null, title: 'mine' }]);
      await engine.close();
    }
  );

  it.each(['before', 'after'])(
    'leaves nothing of a conflict whose answer waits %s the eviction',
    async (order) => {
      const engine = await seed();
      const { promise: answered, resolve: answer } = Promise.withResolvers<ServerResult<Value>>();
      const submit = vi.fn(() => answered);
      const coordinator = await boot(engine, submit);
      await coordinator.emit(edit(1, T2A));
      const flushed = coordinator.flush();
      await vi.waitFor(() => expect(submit).toHaveBeenCalled());

      const theirs = conflict({ id: T2A, project_id: PROJECT_EVICTED, title: 'secret' });
      if (order === 'before') {
        answer(theirs);
        await Promise.resolve();
        await Promise.resolve();
      }
      const revoked = revoke(engine, coordinator);
      answer(theirs);
      await Promise.all([flushed, revoked]);

      expect(coordinator.listConflicts()).toEqual([]);
      expect((await stored(engine)).filter((row) => row.snapshot !== null)).toEqual([]);
      await engine.close();
    }
  );

  it('does not store a write of the project emitted while it is evicted', async () => {
    const engine = await seed();
    const coordinator = await boot(engine, silent);
    const revoked = revoke(engine, coordinator);
    await coordinator.emit(edit(1, T1A));
    await revoked;
    expect(coordinator.snapshot().intents).toEqual([]);
    expect(await stored(engine)).toEqual([]);
    await engine.close();
  });

  it('keeps the other writes of a row in another project, and the conflicts of that project', async () => {
    const engine = await seed();
    const values: Record<string, Value> = {
      [T2A]: { id: T2A, project_id: PROJECT_EVICTED, title: 'secret' },
      [T2B]: { id: T2B, project_id: PROJECT_KEPT, title: 'theirs' },
      [COMMENT_KEPT]: { id: COMMENT_KEPT, body: 'names no task' },
    };
    let online = true;
    const coordinator = await boot(engine, async (intent) => {
      if (!online) throw new Error('offline');
      return conflict(values[intent.entityId] ?? {});
    });
    await coordinator.emit(edit(1, T2A, { title: 'conflicted' }));
    await coordinator.emit(edit(2, T2B, { title: 'kept conflict' }));
    await coordinator.emit(edit(3, COMMENT_KEPT, { title: 'kept by its row' }));
    await coordinator.flush();
    online = false;
    await coordinator.emit(edit(4, T2A, { title: 'kept write' }));
    // The user's own move into the project holds nothing but its id and the user's words.
    await coordinator.emit(edit(5, T2B, { title: 'move', project_id: PROJECT_EVICTED }));

    const evicted = await revoke(engine, coordinator);

    expect(evicted.intents).toEqual([edit(1, T2A).id]);
    expect(idsOf(evicted)).not.toContain(T2A);
    const next = await boot(engine, silent);
    for (const it of [coordinator, next]) {
      expect(it.listConflicts().map((entry) => entry.change['title'])).toEqual([
        'kept conflict',
        'kept by its row',
      ]);
      expect(it.snapshot().intents.map((entry) => entry.change['title'])).toEqual([
        'kept conflict',
        'kept by its row',
        'kept write',
        'move',
      ]);
    }
    await engine.close();
  });

  it('evicts every write of an entity with no row that a conflict puts in the project', async () => {
    const engine = await seed();
    const coordinator = await boot(engine, async () =>
      conflict({ id: GONE, project_id: PROJECT_EVICTED })
    );
    await coordinator.emit(edit(1, GONE));
    await coordinator.flush();
    await coordinator.emit(edit(2, GONE, { title: 'a later edit' }));

    expect(idsOf(await revoke(engine, coordinator))).toContain(GONE);

    expect(coordinator.snapshot().intents).toEqual([]);
    expect(await stored(engine)).toEqual([]);
    await engine.close();
  });

  it('keeps the snapshot of a late answer that names another project', async () => {
    const engine = await seed();
    const { promise: answered, resolve: answer } = Promise.withResolvers<ServerResult<Value>>();
    const submit = vi.fn(() => answered);
    const coordinator = await boot(engine, submit);
    await coordinator.emit(edit(1, T2A));
    const flushed = coordinator.flush();
    await vi.waitFor(() => expect(submit).toHaveBeenCalled());

    await revoke(engine, coordinator);
    answer(conflict({ id: T2A, project_id: PROJECT_KEPT, title: 'theirs' }));
    await flushed;

    expect(coordinator.listConflicts()).toHaveLength(1);
    expect((await stored(engine))[0]?.snapshot).toMatchObject({ value: { title: 'theirs' } });
    await engine.close();
  });
});

describe('evictProject — the entity key is opt-in', () => {
  const FOLLOWERS = `CREATE TABLE task_followers (workspace_id uuid NOT NULL, task_id uuid NOT NULL, user_id uuid NOT NULL);`;
  const USER = '0000000f-1111-4111-8111-111111111111';

  async function seedFollowers(): Promise<PgliteEngine> {
    const engine = await seed();
    await engine.exec(FOLLOWERS);
    await engine.query(
      `INSERT INTO task_followers (workspace_id, task_id, user_id) VALUES ($1, $2, $4), ($1, $3, $4)`,
      [WS, T1A, T2A, USER]
    );
    return engine;
  }

  it('evicts a via-pivot table with no id column and no idColumn, without throwing', async () => {
    const engine = await seedFollowers();
    const tables: EvictProjectScopedTables = {
      ...SCOPED_TABLES,
      task_followers: {
        kind: 'via-pivot',
        column: 'task_id',
        idColumn: null,
        pivot: TASK_PIVOT,
      },
    };
    await expect(evictProject(engine, PROJECT_EVICTED, tables)).resolves.toBeDefined();
    const left = await engine.query<{ task_id: string }>(`SELECT task_id FROM task_followers`);
    expect(left.rows).toEqual([{ task_id: T2A }]);
    await engine.close();
  });

  it('returns entities only from entries that name an idColumn', async () => {
    const engine = await seed();
    const keyed = await evictProject(engine, PROJECT_EVICTED, SCOPED_TABLES);
    expect(idsOf(keyed).sort()).toEqual(
      [
        PROJECT_EVICTED,
        T1A,
        T1B,
        '0000000a-1111-4111-8111-111111111111',
        '0000000c-1111-4111-8111-111111111111',
      ].sort()
    );

    const unkeyedEngine = await seed();
    const unkeyed = await evictProject(unkeyedEngine, PROJECT_EVICTED, {
      tasks: { kind: 'direct', column: 'project_id', idColumn: null },
      projects: { kind: 'self', idColumn: 'id' },
      comments: { kind: 'via-pivot', column: 'task_id', idColumn: null, pivot: TASK_PIVOT },
    });
    expect(idsOf(unkeyed)).toEqual([PROJECT_EVICTED]);
    expect(await countRows(unkeyedEngine, 'comments')).toBe(1);
    await engine.close();
    await unkeyedEngine.close();
  });
});

describe('projectEvictionOrder — the ordering constraint, enforced by construction', () => {
  it('deletes every table that resolves through `tasks` BEFORE `tasks` itself', () => {
    // `tasks` is declared first in SCOPED_TABLES. Taking the map's declaration order would delete
    // the rows that identify `comments`, `task_status_events` and `task_dependencies` before those
    // deletes ran, so all three would match nothing and the data would stay: a silent partial
    // eviction that looks like success.
    const order = projectEvictionOrder(SCOPED_TABLES);
    expect(order).toEqual([
      'comments',
      'projects',
      'task_dependencies',
      'task_status_events',
      'tasks',
    ]);
    for (const dependent of ['comments', 'task_dependencies', 'task_status_events']) {
      expect(order.indexOf(dependent)).toBeLessThan(order.indexOf('tasks'));
    }
  });

  it('orders a NEW entry correctly wherever it is appended, rather than trusting its position', () => {
    // A table appended after `tasks` must still be deleted before it. Position in the object
    // literal carries no meaning.
    const withAppendedEntry: EvictProjectScopedTables = {
      ...SCOPED_TABLES,
      task_followers: {
        kind: 'via-pivot',
        column: 'task_id',
        idColumn: null,
        pivot: TASK_PIVOT,
      },
    };
    const order = projectEvictionOrder(withAppendedEntry);
    expect(order.indexOf('task_followers')).toBeLessThan(order.indexOf('tasks'));
    expect(order.at(-1)).toBe('tasks');
  });

  it('throws on a resolution cycle rather than picking an order that under-deletes', () => {
    const cyclic: EvictProjectScopedTables = {
      a: {
        kind: 'via-pivot',
        column: 'b_id',
        idColumn: null,
        pivot: { idColumn: 'id', projectColumn: 'p', table: 'b' },
      },
      b: {
        kind: 'via-pivot',
        column: 'a_id',
        idColumn: null,
        pivot: { idColumn: 'id', projectColumn: 'p', table: 'a' },
      },
    };
    expect(() => projectEvictionOrder(cyclic)).toThrow(/resolution cycle among a, b/);
  });
});
