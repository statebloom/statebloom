// What a project revocation deletes: `deleteProject`, and `revokeProject` over it.
//
// The property under test is confidentiality, so the assertions are per-table row counts before and
// after, with a second project seeded in every one of the same tables that must survive untouched.
// A test that only checked "some rows went" would pass against a partial revocation, which is the
// failure this primitive is shaped to prevent (see `projectRevocationOrder`).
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
import { createPgliteIntentPersistence } from './intent/store.js';
import { CREATE_INTENTS_TABLE } from './intent/table.js';
import {
  deleteProject,
  projectRevocationOrder,
  type RevokedWrites,
  type RevokeProjectScopedTables,
  type ProjectPivot,
} from './revoke-delete.js';

const WS = '22222222-2222-4222-8222-222222222222';
const PROJECT_REVOKEED = asProjectId('33333333-3333-4333-8333-333333333333');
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
 * first, before the three tables that resolve through it. `revokeProject` derives its own order, so
 * this map must behave identically to any other permutation; the fixture states the "by
 * construction" claim as data.
 */
const SCOPED_TABLES: RevokeProjectScopedTables = {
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
    idColumn: null,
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
  const engine = await openEngine();
  await engine.exec(CREATE_INTENTS_TABLE);
  await engine.exec(SCHEMA);
  await engine.query(
    `INSERT INTO projects (id, workspace_id, name) VALUES ($1, $3, 'Revoked'), ($2, $3, 'Kept')`,
    [PROJECT_REVOKEED, PROJECT_KEPT, WS]
  );
  await engine.query(
    `INSERT INTO tasks (id, workspace_id, project_id, title) VALUES
       ($1, $5, $6, 'revoked a'), ($2, $5, $6, 'revoked b'),
       ($3, $5, $7, 'kept a'),    ($4, $5, $7, 'kept b')`,
    [T1A, T1B, T2A, T2B, WS, PROJECT_REVOKEED, PROJECT_KEPT]
  );
  // One row per project in each table that resolves through a task. Without these the ordering
  // failure below cannot be observed at all.
  await engine.query(
    `INSERT INTO comments (id, workspace_id, task_id, body) VALUES
       ('0000000a-1111-4111-8111-111111111111', $1, $2, 'on the revoked project'),
       ('0000000b-1111-4111-8111-111111111111', $1, $3, 'on the kept project')`,
    [WS, T1A, T2A]
  );
  await engine.query(
    `INSERT INTO task_status_events (id, workspace_id, task_id, to_status) VALUES
       ('0000000c-1111-4111-8111-111111111111', $1, $2, 'in_progress'),
       ('0000000d-1111-4111-8111-111111111111', $1, $3, 'in_progress')`,
    [WS, T1A, T2A]
  );
  // Three edges: one wholly inside the revoked project, one wholly inside the kept project, and one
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
  readonly status?: string;
  readonly table: string;
}

/** Store `writes` as rows of `statebloom_intents`, in order, with the ids '1', '2' and so on. */
async function storeWrites(
  engine: PgliteEngine,
  writes: ReadonlyArray<StoredWrite>
): Promise<void> {
  for (const { change, entity, revision = 0, snapshot, status = 'queued', table } of writes) {
    await engine.query(
      `INSERT INTO statebloom_intents (id, entity_table, entity_id, workspace_id, op, change, expected_revision, audit_label, status, conflict_snapshot, created_at)
       SELECT (count(*) + 1)::text, $1, $2, $3, $7, $4::jsonb, $5, 'test', $8, $6::jsonb, count(*) + 1 FROM statebloom_intents`,
      [
        table,
        String(entity),
        WS,
        JSON.stringify(change),
        revision,
        snapshot === undefined ? null : JSON.stringify(snapshot),
        revision === 0 ? 'create' : 'update',
        status,
      ]
    );
  }
}

/** The part of a revocation that is in the store, with what it deleted. */
const revokeProject = (
  engine: PgliteEngine,
  projectId: ProjectId,
  tables: RevokeProjectScopedTables
): Promise<RevokedWrites> => engine.transaction((tx) => deleteProject(tx, projectId, tables));

/** Runs {@link revokeProject} as the coordinator does, and returns what it deleted. */
async function revokeFrom<V extends object, Table extends string>(
  coordinator: WritePathCoordinator<V, Table>,
  engine: PgliteEngine,
  projectId: ProjectId,
  tables: RevokeProjectScopedTables
): Promise<RevokedWrites> {
  let revoked: RevokedWrites | undefined;
  await internalsOf(coordinator).revoke(
    async () => (revoked = await revokeProject(engine, projectId, tables))
  );
  if (revoked === undefined) throw new Error('nothing was revoked');
  return revoked;
}

/** The ids of the revoked entities, without their tables. */
const idsOf = ({ entities }: RevokedWrites): string[] => entities.map(({ id }) => id);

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

describe('revokeProject', () => {
  it('deletes only the named project rows, per table, and leaves the other project intact', async () => {
    const engine = await seed();
    expect(await counts(engine)).toEqual({
      comments: 2,
      projects: 2,
      task_dependencies: 3,
      task_status_events: 2,
      tasks: 4,
    });

    await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);

    // Per-table counts after revocation. Each number is the kept project's own rows and nothing else:
    // two tasks, one comment, one status event, one wholly-internal edge, one project row. The
    // crossing edge is gone with the revoked project's task.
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

  it('deletes a CROSS-BOUNDARY edge when EITHER endpoint is in the revoked project', async () => {
    const engine = await seed();
    // Revoking the other project must remove the same crossing edge, from its other endpoint.
    await revokeProject(engine, PROJECT_KEPT, SCOPED_TABLES);
    const edges = await engine.query<{
      blocked_task_id: string;
      blocker_task_id: string;
    }>(`SELECT blocker_task_id, blocked_task_id FROM task_dependencies`);
    expect(edges.rows).toEqual([{ blocker_task_id: T1A, blocked_task_id: T1B }]);
    await engine.close();
  });

  it('is idempotent — a retry after a partial failure deletes nothing more', async () => {
    const engine = await seed();
    await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);
    const after = await counts(engine);
    await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);
    expect(await counts(engine)).toEqual(after);
    await engine.close();
  });

  it('leaves every table untouched for a project id that holds no rows', async () => {
    const engine = await seed();
    const before = await counts(engine);
    await revokeProject(engine, asProjectId('99999999-9999-4999-8999-999999999999'), SCOPED_TABLES);
    expect(await counts(engine)).toEqual(before);
    await engine.close();
  });
});

// The project's writes go with its rows: a queued create (no row yet) and a queued edit in the
// revoked project are neither sent nor overlaid afterwards, and no reject names them. The intent
// log is the only copy of an unsent write's field content, so leaving it would keep the revoked
// project readable and send its writes on.
describe('revokeProject with names that need quoting', () => {
  const PIVOT: ProjectPivot = { idColumn: `i"d's`, projectColumn: `owner's "p"`, table: `a"b's` };
  const QUOTED: RevokeProjectScopedTables = {
    [`a"b's`]: { column: PIVOT.projectColumn, idColumn: PIVOT.idColumn, kind: 'direct' },
    [`c"d`]: { column: `up"to's`, idColumn: `k"'`, kind: 'via-pivot', pivot: PIVOT },
    [`e"f`]: {
      columns: [`from"'`, `to"'`],
      idColumn: null,
      kind: 'pivot-endpoints',
      pivot: PIVOT,
    },
    [`p"q`]: { idColumn: `i"d's`, kind: 'self' },
  };

  it('deletes the rows and the intents of the project, and those of no other', async () => {
    const engine = await openEngine();
    await engine.exec(CREATE_INTENTS_TABLE);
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
      // The owner of a conflict is looked up by the queries of `revoke-conflicts.ts`.
      {
        change: { body: 'mine' },
        entity: 'c2',
        revision: 1,
        snapshot: { revision: 2, value: ofPivot('t2') },
        table: `c"d`,
      },
    ]);

    await revokeProject(engine, asProjectId('gone'), QUOTED);

    expect(await idsLeft(engine, `SELECT "i""d's" AS id FROM "p""q"`)).toEqual(['kept']);
    expect(await idsLeft(engine, `SELECT "i""d's" AS id FROM "a""b's"`)).toEqual(['t2']);
    expect(await idsLeft(engine, `SELECT "k""'" AS id FROM "c""d"`)).toEqual(['c2']);
    expect(await idsLeft(engine, `SELECT "from""'" AS id FROM "e""f"`)).toEqual(['t2']);
    expect(
      await idsLeft(engine, 'SELECT entity_id AS id FROM statebloom_intents ORDER BY created_at')
    ).toEqual(['t2', 't4', 'c4', 'c2']);
    await engine.close();
  });
});

describe('revokeProject and the intent log', () => {
  const T_NEW = '00000005-1111-4111-8111-111111111111'; // created offline in the revoked project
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
    op: expectedRevision === 0 ? ('create' as const) : ('update' as const),
    expectedRevision,
    auditLabel,
    createdAt: 1,
  });

  it('deletes the queued create and edit of the revoked project in the same transaction; the coordinator drops them', async () => {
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
          return { kind: 'reject' };
        },
      },
      initial: createLog<Row>({
        tasks: {
          [T1A]: { value: { title: 'revoked a' }, revision: 1 },
          [T1B]: { value: { title: 'revoked b' }, revision: 1 },
          [T2A]: { value: { title: 'kept a' }, revision: 1 },
        },
      }),
    });
    // Refused before the revocation, so a reject names the revoked project's task.
    await coordinator.emit(write('a0000000-0000-4000-8000-000000000001', T1B, { title: 'x' }, 1));
    await coordinator.flush();
    expect(coordinator.listRejects()).toHaveLength(1);
    sent.length = 0;

    const create = write(
      'a0000000-0000-4000-8000-000000000002',
      T_NEW,
      { workspace_id: WS, project_id: PROJECT_REVOKEED, title: 'secret plan' },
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

    const revoked = await revokeFrom(coordinator, engine, PROJECT_REVOKEED, SCOPED_TABLES);

    // The project, its tasks, the comment and status event on its task, and the two unsynced creates.
    expect(idsOf(revoked).sort()).toEqual(
      [
        PROJECT_REVOKEED,
        T1A,
        T1B,
        T_NEW,
        C_NEW,
        '0000000a-1111-4111-8111-111111111111',
        '0000000c-1111-4111-8111-111111111111',
      ].sort()
    );
    // In the store: only the kept project's write is left in the log the overlay reads.
    expect(await idsLeft(engine, 'SELECT id FROM statebloom_intents')).toEqual([kept.id]);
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
          return { kind: 'reject' };
        },
      },
    });
    const task = 'ABCDEF01-1111-4111-8111-111111111111';
    await coordinator.emit(
      write(
        'a0000000-0000-4000-8000-000000000008',
        task,
        { workspace_id: WS, project_id: PROJECT_REVOKEED, title: 'secret plan' },
        0,
        'task.create'
      )
    );

    const revoked = await revokeFrom(coordinator, engine, PROJECT_REVOKEED, SCOPED_TABLES);
    expect(idsOf(revoked)).toContain(task.toLowerCase());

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

    const revoked = await revokeProject(
      engine,
      asProjectId('99999999-9999-4999-8999-999999999999'),
      SCOPED_TABLES
    );

    expect(revoked.intents).toEqual([]);
    expect(await countRows(engine, 'statebloom_intents')).toBe(1);
    await engine.close();
  });
});

// A task that is only a create in the log still decides whose the synced rows on
// it are, and a payload keeps the spelling of an id that a uuid column would have normalised.
describe('revokeProject and rows on a task with no synced row', () => {
  const NEW_REVOKEED = '00000021-1111-4111-8111-111111111111';
  const NEW_KEPT = '00000022-1111-4111-8111-111111111111';
  const UNKNOWN = '00000023-1111-4111-8111-111111111111';
  const ON_REVOKEED = '0000002a-1111-4111-8111-111111111111';
  const ON_KEPT = '0000002b-1111-4111-8111-111111111111';
  const ON_UNKNOWN = '0000002c-1111-4111-8111-111111111111';

  const logWrite = (
    engine: PgliteEngine,
    table: string,
    entity: string,
    change: object,
    revision = 0
  ): Promise<void> => storeWrites(engine, [{ change, entity, revision, table }]);
  const logTask = (
    engine: PgliteEngine,
    entity: string,
    project: ProjectId,
    status = 'confirmed'
  ): Promise<void> =>
    storeWrites(engine, [{ change: { project_id: project }, entity, status, table: 'tasks' }]);

  /** Synced comments on two unsynced tasks and an unknown one, and edges between them and T2A. */
  async function seedDependents(): Promise<PgliteEngine> {
    const engine = await seed();
    await engine.query(
      `INSERT INTO comments (id, workspace_id, task_id, body) VALUES
         ($1, $7, $4, 'secret'), ($2, $7, $5, 'mine'), ($3, $7, $6, 'whose?')`,
      [ON_REVOKEED, ON_KEPT, ON_UNKNOWN, NEW_REVOKEED, NEW_KEPT, UNKNOWN, WS]
    );
    await engine.query(
      `INSERT INTO task_dependencies (workspace_id, blocker_task_id, blocked_task_id) VALUES
         ($1, $2, $3), ($1, $2, $4)`,
      [WS, T2A, NEW_REVOKEED, NEW_KEPT]
    );
    await logTask(engine, NEW_KEPT, PROJECT_KEPT);
    return engine;
  }

  const NEW_COMMENTS = `SELECT id::text AS id FROM comments WHERE id::text LIKE '0000002%' ORDER BY id`;
  const EDGES_OF_T2A = `SELECT blocked_task_id::text AS id FROM task_dependencies
    WHERE blocker_task_id = '${T2A}' ORDER BY blocked_task_id`;

  it('deletes the synced rows on a task that is only a create the server accepted', async () => {
    const engine = await seedDependents();
    await logTask(engine, NEW_REVOKEED, PROJECT_REVOKEED);
    await logWrite(engine, 'comments', ON_REVOKEED, { body: 'secret edit' }, 1);

    const revoked = await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);

    // The comment whose task nothing ties to a project may be the revoked one's.
    expect(await idsLeft(engine, NEW_COMMENTS)).toEqual([ON_KEPT]);
    expect(await idsLeft(engine, EDGES_OF_T2A)).toEqual([T2B, NEW_KEPT]);
    expect(idsOf(revoked)).toEqual(expect.arrayContaining([NEW_REVOKEED, ON_REVOKEED, ON_UNKNOWN]));
    expect(revoked.incomplete).toEqual(['comments']);
    // The edit of the comment goes with it.
    expect(await idsLeft(engine, 'SELECT entity_id::text AS id FROM statebloom_intents')).toEqual([
      NEW_KEPT,
    ]);
    await engine.close();
  });

  it('deletes a link to a task that a create without an answer puts in the project, until a snapshot', async () => {
    const engine = await seedDependents();
    await logTask(engine, NEW_REVOKEED, PROJECT_REVOKEED, 'pending');
    const revoked = await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);
    expect(await idsLeft(engine, EDGES_OF_T2A)).toEqual([T2B, NEW_KEPT]);
    expect([...revoked.incomplete].sort()).toEqual(['comments', 'task_dependencies']);
    await engine.close();
  });

  it('deletes what names a task nothing ties to a project, and keeps what something does', async () => {
    const engine = await seedDependents();
    await engine.exec('ALTER TABLE comments ALTER task_id DROP NOT NULL;');
    await engine.query(
      `INSERT INTO comments (id, workspace_id, task_id, body) VALUES ($1, $2, NULL, 'on no task')`,
      [NEW_REVOKEED, WS]
    );
    const conflict = (table: string, entity: string, value: object): StoredWrite => ({
      change: {},
      entity,
      revision: 1,
      snapshot: { value },
      table,
    });
    const TASK_BY_CONFLICT = '00000024-1111-4111-8111-111111111111';
    const [CREATE_GONE, EDIT_GONE, ON_CONFLICTED, OF_NO_TASK, MOVED] = [
      '00000041-1111-4111-8111-111111111111',
      '00000042-1111-4111-8111-111111111111',
      '00000043-1111-4111-8111-111111111111',
      '00000044-1111-4111-8111-111111111111',
      '00000045-1111-4111-8111-111111111111',
    ] as const;
    await storeWrites(engine, [
      conflict('tasks', TASK_BY_CONFLICT, { project_id: PROJECT_KEPT }),
      { change: { body: 'mine', task_id: UNKNOWN }, entity: CREATE_GONE, table: 'comments' },
      { change: { body: 'mine' }, entity: EDIT_GONE, revision: 1, table: 'comments' },
      {
        change: { body: 'mine', task_id: TASK_BY_CONFLICT },
        entity: ON_CONFLICTED,
        table: 'comments',
      },
      { change: { body: 'mine' }, entity: OF_NO_TASK, table: 'comments' },
      conflict('comments', MOVED, { task_id: T2A }),
      { change: { body: 'mine' }, entity: MOVED, revision: 1, table: 'comments' },
    ]);

    await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);

    expect(await idsLeft(engine, NEW_COMMENTS)).toEqual([NEW_REVOKEED, ON_KEPT]);
    const left = await idsLeft(
      engine,
      'SELECT DISTINCT entity_id AS id FROM statebloom_intents ORDER BY id'
    );
    expect(left).toEqual([NEW_KEPT, TASK_BY_CONFLICT, ON_CONFLICTED, OF_NO_TASK, MOVED]);
    await engine.close();
  });

  it('returns a synced comment that has no write of its own', async () => {
    const engine = await seedDependents();
    await logWrite(engine, 'tasks', NEW_REVOKEED, { project_id: PROJECT_REVOKEED });
    const revoked = await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);
    expect(idsOf(revoked)).toContain(ON_REVOKEED);
    await engine.close();
  });

  it('keeps the rows on a task created in the project whose synced row is in another', async () => {
    const engine = await seed();
    await logWrite(engine, 'tasks', T2A, { project_id: PROJECT_REVOKEED });
    await logWrite(engine, 'comments', ON_KEPT, { task_id: T2A, body: 'mine' });
    await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);
    expect(await countRows(engine, 'comments')).toBe(1);
    expect(await countRows(engine, 'task_status_events')).toBe(1);
    expect(
      await idsLeft(
        engine,
        'SELECT entity_id::text AS id FROM statebloom_intents ORDER BY entity_id'
      )
    ).toEqual([T2A, ON_KEPT]);
    await engine.close();
  });

  it('keeps the writes of a task that moved out of the project while its create is in the log', async () => {
    const engine = await seed();
    // A table whose entry reads the same project column, so the task's create matches it too.
    await engine.exec('CREATE TABLE milestones (id uuid PRIMARY KEY, project_id uuid NOT NULL);');
    await logWrite(engine, 'tasks', T2A, {
      project_id: PROJECT_REVOKEED,
      title: 'before the move',
    });
    await logWrite(engine, 'tasks', T2A, { title: 'mine' }, 2);
    await logWrite(engine, 'tasks', NEW_REVOKEED, { project_id: PROJECT_REVOKEED });

    const revoked = await revokeProject(engine, PROJECT_REVOKEED, {
      ...SCOPED_TABLES,
      milestones: { kind: 'direct', column: 'project_id', idColumn: 'id' },
    });

    expect(idsOf(revoked)).not.toContain(T2A);
    expect(idsOf(revoked)).toContain(NEW_REVOKEED);
    expect(await idsLeft(engine, 'SELECT entity_id::text AS id FROM statebloom_intents')).toEqual([
      T2A,
      T2A,
    ]);
    await engine.close();
  });

  const compact = (id: string): string => id.replaceAll('-', '');
  it.each([
    ['upper case', (id: string) => id.toUpperCase()],
    ['no hyphens', compact],
    ['braces', (id: string) => `{${id}}`],
  ])('matches a create and a revocation that spell a UUID differently: %s', async (_, spell) => {
    const project = 'abcdef00-3333-4333-8333-333333333333';
    const task = 'abcdef01-1111-4111-8111-111111111111';
    const comment = 'abcdef02-1111-4111-8111-111111111111';
    for (const [logged, revoked] of [
      [spell(project), project],
      [project, spell(project)],
    ] as const) {
      const engine = await seed();
      await logWrite(engine, 'projects', project, { name: 'secret' });
      await logWrite(engine, 'tasks', task, { project_id: logged });
      await logWrite(engine, 'comments', comment, { task_id: spell(task) });
      await logWrite(engine, 'tasks', NEW_KEPT, { project_id: spell(PROJECT_KEPT) });
      await revokeProject(engine, asProjectId(revoked), SCOPED_TABLES);
      expect(await idsLeft(engine, 'SELECT entity_id::text AS id FROM statebloom_intents')).toEqual(
        [NEW_KEPT]
      );
      await engine.close();
    }
  });

  it('revokes an unsynced create whose id, not a UUID, is that of a row in another table', async () => {
    const engine = await openEngine();
    await engine.exec(CREATE_INTENTS_TABLE);
    await engine.exec(`
      CREATE TABLE tasks (id integer PRIMARY KEY, project_id integer NOT NULL);
      CREATE TABLE comments (id integer PRIMARY KEY, task_id integer NOT NULL);
      INSERT INTO tasks VALUES (70, 7), (5, 8);
    `);
    await storeWrites(engine, [
      { table: 'comments', entity: 5, change: { task_id: 70, body: 'secret' } },
    ]);
    const revoked = await revokeProject(engine, asProjectId('7'), {
      tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
      comments: { kind: 'via-pivot', column: 'task_id', idColumn: 'id', pivot: TASK_PIVOT },
    });
    expect(idsOf(revoked).sort()).toEqual(['5', '70']);
    expect(await countRows(engine, 'statebloom_intents')).toBe(0);
    // Task 5, of the other project, stays.
    expect(await idsLeft(engine, 'SELECT id::text AS id FROM tasks')).toEqual(['5']);
    await engine.close();
  });

  it('reads the project of a row that was made again from its newest create', async () => {
    const engine = await seed();
    await logWrite(engine, 'tasks', NEW_KEPT, { project_id: PROJECT_REVOKEED });
    await logWrite(engine, 'tasks', NEW_KEPT, { project_id: PROJECT_KEPT });
    await logWrite(engine, 'comments', ON_KEPT, { task_id: NEW_KEPT });
    await logWrite(engine, 'tasks', NEW_REVOKEED, { project_id: PROJECT_KEPT });
    await logWrite(engine, 'tasks', NEW_REVOKEED, { project_id: PROJECT_REVOKEED });
    await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);
    const left = await idsLeft(
      engine,
      'SELECT DISTINCT entity_id AS id FROM statebloom_intents ORDER BY id'
    );
    expect(left).toEqual([NEW_KEPT, ON_KEPT]);
    await engine.close();
  });

  it('matches ids in text columns: a UUID in any spelling, any other id by exact case', async () => {
    const engine = await openEngine();
    await engine.exec(CREATE_INTENTS_TABLE);
    await engine.exec(`
      CREATE TABLE tasks (id text PRIMARY KEY, project_id text NOT NULL);
      INSERT INTO tasks VALUES ('t1', 'aB'), ('t2', 'Ab'), ('${T1A}', '${PROJECT_REVOKEED}');
    `);
    await storeWrites(engine, [
      { table: 'tasks', entity: 'n1', change: { project_id: 'aB' } },
      { table: 'tasks', entity: 'n2', change: { project_id: 'Ab' } },
      { table: 'tasks', entity: T1A.toUpperCase(), change: { title: 'secret edit' }, revision: 1 },
    ]);
    const tables: RevokeProjectScopedTables = {
      tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
    };
    const revoked = await revokeProject(engine, asProjectId('aB'), tables);
    expect(idsOf(revoked).sort()).toEqual(['n1', 't1']);
    // The entity comes back as the log spells it, which is what the coordinator matches.
    const respelt = await revokeProject(engine, asProjectId(compact(PROJECT_REVOKEED)), tables);
    expect(idsOf(respelt)).toContain(T1A.toUpperCase());
    expect(await idsLeft(engine, 'SELECT id FROM tasks')).toEqual(['t2']);
    expect(await idsLeft(engine, 'SELECT entity_id AS id FROM statebloom_intents')).toEqual(['n2']);
    await engine.close();
  });
});

describe('revokeProject with ids that are unique only per table', () => {
  const tables: RevokeProjectScopedTables = {
    tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
    comments: { kind: 'via-pivot', column: 'task_id', idColumn: 'id', pivot: TASK_PIVOT },
  };

  /** Task 70 is in project 7, tasks 5 and 80 in project 8, as is comment 6. */
  async function seedIntegerIds(): Promise<PgliteEngine> {
    const engine = await openEngine();
    await engine.exec(CREATE_INTENTS_TABLE);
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
        `SELECT change->>'label' AS label FROM statebloom_intents ORDER BY id`
      )
    ).rows.map((row) => row.label);

  it("keeps what depends on another project's unsynced task whose id a comment of this one has", async () => {
    const engine = await seedIntegerIds();
    await engine.exec(`
      INSERT INTO comments VALUES (21, 5);
      DELETE FROM tasks WHERE id = 5;
    `);
    await storeWrites(engine, [
      {
        table: 'tasks',
        entity: 5,
        change: { label: 'task 5', project_id: 8 },
        status: 'confirmed',
      },
      { table: 'comments', entity: 12, change: { label: 'comment on task 5', task_id: 5 } },
      { table: 'comments', entity: 21, change: { label: 'edit of comment 21' }, revision: 1 },
    ]);
    await storeWrites(engine, [
      { table: 'comments', entity: 5, change: { label: 'gone: comment 5', task_id: 70 } },
    ]);
    await revokeProject(engine, asProjectId('7'), tables);
    expect((await idsLeft(engine, 'SELECT id::text AS id FROM comments')).sort()).toEqual([
      '21',
      '6',
    ]);
    expect(await logged(engine)).toEqual(['task 5', 'comment on task 5', 'edit of comment 21']);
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
    const revoked = await revokeProject(engine, asProjectId('7'), tables);
    const { intents, namesProject } = revoked;
    expect(await logged(engine)).toEqual(['kept: its row', 'kept: no row', 'kept: an edit']);
    expect(revoked.entities).toEqual([{ id: '70', table: 'tasks' }]);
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

    const { namesProject } = await revokeProject(engine, asProjectId('7'), {
      ...tables,
      projects: { kind: 'self', idColumn: 'id' },
    });

    expect(await logged(engine)).toEqual([
      'conflict in project 8',
      'conflict on comment 70',
      'edit of comment 70',
      'edit of project 8',
    ]);
    // The answer to a write that was on the wire is judged alike.
    expect(namesProject({ id: 80, project_id: 8 }, 'tasks')).toBe(false);
    expect(namesProject({ id: 71, task_id: 8 }, 'comments')).toBe(true);
    await engine.close();
  });

  it('drops from memory only the writes of the revoked table', async () => {
    const engine = await openEngine();
    const coordinator = await bootCoordinator<Record<string, unknown>, string>({
      engine,
      schema: {
        entities: { comments: 'id', tasks: 'id' },
        sql: `CREATE TABLE tasks (id integer PRIMARY KEY, project_id integer NOT NULL);

CREATE TABLE comments (id integer PRIMARY KEY, task_id integer NOT NULL);
`,
      },
      submit: { submit: async () => ({ kind: 'reject' }) },
      workspaceId: asWorkspaceId(WS),
    });
    await engine.exec(`
      INSERT INTO tasks VALUES (70, 7), (80, 8);
      INSERT INTO comments VALUES (70, 80);
    `);
    for (const [createdAt, entityTable] of ['tasks', 'comments'].entries()) {
      await coordinator.emit({
        auditLabel: 'row.edit',
        change: { label: `edit of ${entityTable} 70` },
        entityId: asEntityId('70'),
        entityTable,
        op: 'update',
        expectedRevision: 1,
        id: asIntentId(`write ${entityTable}`),
        createdAt,
      });
    }

    await revokeFrom(coordinator, engine, asProjectId('7'), tables);

    const left = coordinator.snapshot().intents.map((it) => it.change['label']);
    expect(left).toEqual(['edit of comments 70']);
    expect(await logged(engine)).toEqual(left);
    await engine.close();
  });

  const UNRELATED_CONFLICT: StoredWrite = {
    change: { label: 'conflict' },
    entity: 80,
    revision: 1,
    snapshot: { value: { id: 80, project_id: 8 } },
    table: 'tasks',
  };
  const taskIds = 'SELECT id::text AS id FROM tasks ORDER BY tasks.id';
  const commentIds = 'SELECT id::text AS id FROM comments ORDER BY comments.id';

  it.each<[string, StoredWrite[]]>([
    ['no conflict', []],
    ['a conflict of another row', [UNRELATED_CONFLICT]],
  ])(
    'reads the project of a create from the columns its table declares, with %s in the log',
    async (_, conflicts) => {
      const engine = await seedIntegerIds();
      await engine.exec('INSERT INTO comments VALUES (31, 20);');
      await storeWrites(engine, [
        // `task_id` refers to a task for a comment. Here it is a parent task, of project 7.
        {
          table: 'tasks',
          entity: 20,
          change: { label: 'task', project_id: 8, task_id: 70 },
          status: 'confirmed',
        },
        { table: 'comments', entity: 30, change: { label: 'comment', project_id: 7, task_id: 20 } },
        { table: 'tasks', entity: 21, change: { label: 'inbox', project_id: null, task_id: 70 } },
        ...conflicts,
      ]);

      const revoked = await revokeProject(engine, asProjectId('7'), tables);

      expect(await logged(engine)).toEqual([
        'task',
        'comment',
        'inbox',
        ...conflicts.map(() => 'conflict'),
      ]);
      expect(await idsLeft(engine, commentIds)).toEqual(['6', '31']);
      expect(idsOf(revoked)).toEqual(['70']);
      expect(revoked.incomplete).toEqual([]);
      await engine.close();
    }
  );

  it('reads the project of an entity from its declared column in the row of a conflict', async () => {
    const engine = await seedIntegerIds();
    await storeWrites(engine, [
      {
        change: { label: 'conflicted' },
        entity: 20,
        revision: 1,
        snapshot: { value: { id: 20, project_id: 8, task_id: 70 } },
        table: 'tasks',
      },
      { table: 'tasks', entity: 20, change: { label: 'later edit' }, revision: 1 },
    ]);
    await revokeProject(engine, asProjectId('7'), tables);
    // The row itself names a task of the project, so it goes.
    expect(await logged(engine)).toEqual(['later edit']);
    await engine.close();
  });

  it.each(
    ['queued', 'pending', 'rejected'].flatMap((status) =>
      [7, 8].flatMap((project) =>
        ['no conflict', 'conflicts'].map((others) => [status, project, others] as const)
      )
    )
  )(
    'takes a %s create in project %i for no proof of the project of a synced comment on its id, with %s in the log',
    async (status, project, others) => {
      const engine = await seedIntegerIds();
      await engine.exec('INSERT INTO comments VALUES (9, 40);');
      const conflicts: StoredWrite[] = [
        UNRELATED_CONFLICT,
        {
          change: { label: 'gone: the row of the server is on it' },
          entity: 42,
          revision: 1,
          snapshot: { value: { id: 42, task_id: 40 } },
          table: 'comments',
        },
      ];
      await storeWrites(engine, [
        { change: { label: 'task', project_id: project }, entity: 40, status, table: 'tasks' },
        // The user's own comment on the task they made is of the project they meant.
        { change: { label: 'comment', task_id: 40 }, entity: 41, status, table: 'comments' },
        { change: { label: 'gone: edit' }, entity: 9, revision: 1, table: 'comments' },
        ...(others === 'conflicts' ? conflicts : []),
      ]);

      const revoked = await revokeProject(engine, asProjectId('7'), tables);

      expect(await idsLeft(engine, commentIds)).toEqual(['6']);
      // It may be another project's, so the table needs a snapshot.
      expect(revoked.incomplete).toEqual(['comments']);
      expect(await logged(engine)).toEqual([
        ...(project === 7 ? [] : ['task', 'comment']),
        ...(others === 'conflicts' ? ['conflict'] : []),
      ]);
      await engine.close();
    }
  );

  it('reads the project of a row from the create the server took, not from a later refused one', async () => {
    const engine = await seedIntegerIds();
    await engine.exec('INSERT INTO comments VALUES (9, 40), (10, 41);');
    const create = (entity: number, project: number, status: string): StoredWrite => ({
      change: { label: `${status} ${entity}`, project_id: project },
      entity,
      status,
      table: 'tasks',
    });
    await storeWrites(engine, [
      create(40, 7, 'confirmed'),
      create(40, 8, 'rejected'),
      create(41, 8, 'confirmed'),
      create(41, 7, 'rejected'),
    ]);
    const revoked = await revokeProject(engine, asProjectId('7'), tables);
    expect(await idsLeft(engine, commentIds)).toEqual(['6', '10']);
    expect(await logged(engine)).toEqual(['confirmed 41', 'rejected 41']);
    expect(revoked.incomplete).toEqual([]);
    await engine.close();
  });

  it('keeps the conflicts on rows known to be in no project, and no other without a project', async () => {
    const engine = await seedIntegerIds();
    await engine.exec(`
      ALTER TABLE tasks ALTER project_id DROP NOT NULL;
      ALTER TABLE comments ALTER task_id DROP NOT NULL;
      INSERT INTO tasks VALUES (1, NULL), (2, NULL);
      INSERT INTO comments VALUES (11, 1), (12, NULL), (13, NULL), (14, 50), (15, 99);
    `);
    const conflicted = (
      table: string,
      entity: number,
      label: string,
      value: Record<string, unknown>
    ): StoredWrite => ({ change: { label }, entity, revision: 1, snapshot: { value }, table });
    await storeWrites(engine, [
      conflicted('tasks', 1, 'by its row', { id: 1, project_id: null }),
      conflicted('tasks', 50, 'by the row of the server', { id: 50, project_id: null }),
      conflicted('comments', 11, 'by its task', { id: 11, task_id: 1 }),
      conflicted('comments', 12, 'on no task', { id: 12, task_id: null }),
      conflicted('comments', 51, 'on a conflicted task', { id: 51, task_id: 50 }),
      conflicted('tasks', 2, 'gone: moved into the project', { id: 2, project_id: 7 }),
      conflicted('comments', 13, 'gone: on an unknown task now', { id: 13, task_id: 99 }),
      conflicted('comments', 15, 'gone: a row on an unknown task', { id: 15 }),
      conflicted('tasks', 52, 'gone: says nothing', { id: 52 }),
    ]);

    const revoked = await revokeProject(engine, asProjectId('7'), tables);

    expect(await logged(engine)).toEqual([
      'by its row',
      'by the row of the server',
      'by its task',
      'on no task',
      'on a conflicted task',
    ]);
    expect(await idsLeft(engine, taskIds)).toEqual(['1', '2', '5', '80']);
    expect(await idsLeft(engine, commentIds)).toEqual(['6', '11', '12', '13', '14']);
    expect(revoked.incomplete).toEqual(['comments']);
    await engine.close();
  });

  it('tells ids that differ only in case apart', async () => {
    const engine = await openEngine();
    await engine.exec(CREATE_INTENTS_TABLE);
    await engine.exec(`
      CREATE TABLE tasks (id text PRIMARY KEY, project_id text NOT NULL);
      INSERT INTO tasks VALUES ('t1', 'Ab');
    `);
    await storeWrites(engine, [
      { table: 'tasks', entity: 't1', change: { label: 'kept' }, revision: 1 },
      { table: 'tasks', entity: 'T1', change: { label: 'edit of T1' }, revision: 1 },
    ]);
    await storeWrites(engine, [
      { table: 'tasks', entity: 'T1', change: { label: 'T1', project_id: 'aB' } },
      { table: 'tasks', entity: 't2', change: { label: 'kept too', project_id: 'Ab' } },
    ]);
    await revokeProject(engine, asProjectId('aB'), {
      tasks: { kind: 'direct', column: 'project_id', idColumn: 'id' },
    });
    expect(await logged(engine)).toEqual(['kept', 'kept too']);
    await engine.close();
  });
});

// A conflict keeps the server's row in `conflict_snapshot`. The row names the project it is in, which
// may be another than the one the local row names, or the only one left once the feed deleted that row.
describe('revokeProject and the conflicts of the project', () => {
  type Value = Record<string, unknown>;
  const GONE = '00000031-1111-4111-8111-111111111111'; // an entity with no row here
  const UNKNOWN = '00000032-1111-4111-8111-111111111111'; // a task nothing here ties to a project
  const COMMENT_REVOKEED = '0000000a-1111-4111-8111-111111111111';
  const COMMENT_KEPT = '0000000b-1111-4111-8111-111111111111';
  const ws = asWorkspaceId(WS);

  const boot = (engine: PgliteEngine, submit: IntentSubmitPort<Value>['submit']) =>
    bootCoordinator<Value, string>({
      engine,
      schema: { entities: ENTITIES, sql: SCHEMA },
      submit: { submit },
      workspaceId: ws,
    });
  const silent = () => new Promise<never>(() => {});
  const conflict = (serverValue: Value): ServerResult<Value> => ({
    kind: 'conflict',
    serverRevision: 5,
    serverValue,
  });
  const edit = (
    n: number,
    entityId: string,
    change: Value = { title: 'mine' },
    entityTable = entityId === COMMENT_REVOKEED || entityId === COMMENT_KEPT ? 'comments' : 'tasks'
  ) => ({
    id: asIntentId(`b0000000-0000-4000-8000-00000000000${n}`),
    entityTable,
    entityId: asEntityId(entityId),
    change,
    op: 'update' as const,
    expectedRevision: 1,
    auditLabel: 'task.title.update',
    createdAt: n,
  });
  const stored = async (engine: PgliteEngine) =>
    (
      await engine.query<{ snapshot: unknown; title: unknown }>(
        `SELECT conflict_snapshot AS snapshot, change->>'title' AS title FROM statebloom_intents ORDER BY created_at`
      )
    ).rows;
  const revoke = (engine: PgliteEngine, coordinator: WritePathCoordinator<Value>) =>
    revokeFrom(coordinator, engine, PROJECT_REVOKEED, SCOPED_TABLES);

  const EDGE = { blocker_task_id: T1B, blocked_task_id: T2B };
  const OF_THE_PROJECT: ReadonlyArray<readonly [string, string, Value]> = [
    ['direct, no row', GONE, { id: GONE, project_id: PROJECT_REVOKEED }],
    ['direct, a row in it', T1A, { id: T1A, project_id: PROJECT_REVOKEED }],
    ['direct, a row in another project', T2A, { id: T2A, project_id: PROJECT_REVOKEED }],
    ['direct, another spelling', T2A, { project_id: PROJECT_REVOKEED.toUpperCase() }],
    ['via-pivot, no row', GONE, { id: GONE, task_id: T1A }],
    ['via-pivot, a row in it', COMMENT_REVOKEED, { id: COMMENT_REVOKEED, task_id: T1A }],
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
      await engine.close();
    }
  );

  it.each(OF_THE_PROJECT.filter(([, entity]) => entity !== T1A && entity !== COMMENT_REVOKEED))(
    'stores a conflict answered after the revocation without its snapshot: %s',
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

      expect(coordinator.listConflicts()).toEqual([]);
      // The user still learns that the write did not go through.
      expect(coordinator.listRejects()).toMatchObject([
        { change: { title: 'mine' }, reason: 'refused' },
      ]);
      expect(await stored(engine)).toEqual([{ snapshot: null, title: 'mine' }]);
      await engine.close();
    }
  );

  it.each(['before', 'after'])(
    'leaves nothing of a conflict whose answer waits %s the revocation',
    async (order) => {
      const engine = await seed();
      const { promise: answered, resolve: answer } = Promise.withResolvers<ServerResult<Value>>();
      const submit = vi.fn(() => answered);
      const coordinator = await boot(engine, submit);
      await coordinator.emit(edit(1, T2A));
      const flushed = coordinator.flush();
      await vi.waitFor(() => expect(submit).toHaveBeenCalled());

      const theirs = conflict({ id: T2A, project_id: PROJECT_REVOKEED, title: 'secret' });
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

  it('does not store a write of the project emitted while it is revoked', async () => {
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
      [T2A]: { id: T2A, project_id: PROJECT_REVOKEED, title: 'secret' },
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
    await coordinator.emit(edit(5, T2B, { title: 'move', project_id: PROJECT_REVOKEED }));

    const revoked = await revoke(engine, coordinator);

    expect(revoked.intents).toEqual([edit(1, T2A).id]);
    expect(idsOf(revoked)).not.toContain(T2A);
    expect(coordinator.listConflicts().map((entry) => entry.change['title'])).toEqual([
      'kept conflict',
      'kept by its row',
    ]);
    const left = ['kept conflict', 'kept by its row', 'kept write', 'move'];
    expect(coordinator.snapshot().intents.map((entry) => entry.change['title'])).toEqual(left);
    expect((await stored(engine)).map((row) => row.title)).toEqual(left);
    await engine.close();
  });

  it('keeps the writes of a row that is in no project now, whatever project its conflict names', async () => {
    const engine = await seed();
    await engine.exec('ALTER TABLE tasks ALTER project_id DROP NOT NULL;');
    const coordinator = await boot(engine, async () =>
      conflict({ id: T1A, project_id: PROJECT_REVOKEED })
    );
    await coordinator.emit(edit(1, T1A));
    await coordinator.flush();
    await engine.query('UPDATE tasks SET project_id = NULL WHERE id = $1', [T1A]);
    await coordinator.emit(edit(2, T1A, { title: 'kept' }));

    await revoke(engine, coordinator);

    expect(coordinator.listConflicts()).toEqual([]);
    expect((await stored(engine)).map((row) => row.title)).toEqual(['kept']);
    expect(coordinator.snapshot().intents.map((it) => it.change['title'])).toEqual(['kept']);
    await engine.close();
  });

  it('revokes every write of an entity with no row that a conflict puts in the project', async () => {
    const engine = await seed();
    const coordinator = await boot(engine, async () =>
      conflict({ id: GONE, project_id: PROJECT_REVOKEED })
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

describe('revokeProject — the entity key is opt-in', () => {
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

  it('revokes a via-pivot table with no id column and no idColumn, without throwing', async () => {
    const engine = await seedFollowers();
    const tables: RevokeProjectScopedTables = {
      ...SCOPED_TABLES,
      task_followers: {
        kind: 'via-pivot',
        column: 'task_id',
        idColumn: null,
        pivot: TASK_PIVOT,
      },
    };
    await expect(revokeProject(engine, PROJECT_REVOKEED, tables)).resolves.toBeDefined();
    const left = await engine.query<{ task_id: string }>(`SELECT task_id FROM task_followers`);
    expect(left.rows).toEqual([{ task_id: T2A }]);
    await engine.close();
  });

  it('returns entities only from entries that name an idColumn', async () => {
    const engine = await seed();
    const keyed = await revokeProject(engine, PROJECT_REVOKEED, SCOPED_TABLES);
    expect(idsOf(keyed).sort()).toEqual(
      [
        PROJECT_REVOKEED,
        T1A,
        T1B,
        '0000000a-1111-4111-8111-111111111111',
        '0000000c-1111-4111-8111-111111111111',
      ].sort()
    );

    const unkeyedEngine = await seed();
    const unkeyed = await revokeProject(unkeyedEngine, PROJECT_REVOKEED, {
      tasks: { kind: 'direct', column: 'project_id', idColumn: null },
      projects: { kind: 'self', idColumn: 'id' },
      comments: { kind: 'via-pivot', column: 'task_id', idColumn: null, pivot: TASK_PIVOT },
    });
    expect(idsOf(unkeyed)).toEqual([PROJECT_REVOKEED]);
    expect(await countRows(unkeyedEngine, 'comments')).toBe(1);
    await engine.close();
    await unkeyedEngine.close();
  });
});

describe('projectRevocationOrder — the ordering constraint, enforced by construction', () => {
  it('deletes every table that resolves through `tasks` BEFORE `tasks` itself', () => {
    // `tasks` is declared first in SCOPED_TABLES. Taking the map's declaration order would delete
    // the rows that identify `comments`, `task_status_events` and `task_dependencies` before those
    // deletes ran, so all three would match nothing and the data would stay: a silent partial
    // revocation that looks like success.
    const order = projectRevocationOrder(SCOPED_TABLES);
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
    const withAppendedEntry: RevokeProjectScopedTables = {
      ...SCOPED_TABLES,
      task_followers: {
        kind: 'via-pivot',
        column: 'task_id',
        idColumn: null,
        pivot: TASK_PIVOT,
      },
    };
    const order = projectRevocationOrder(withAppendedEntry);
    expect(order.indexOf('task_followers')).toBeLessThan(order.indexOf('tasks'));
    expect(order.at(-1)).toBe('tasks');
  });

  it('throws on a resolution cycle rather than picking an order that under-deletes', () => {
    const cyclic: RevokeProjectScopedTables = {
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
    expect(() => projectRevocationOrder(cyclic)).toThrow(/resolution cycle among a, b/);
  });
});
