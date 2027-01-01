// `revokeProject` on an open store: after it the rows, the writes and the conflicts of the project are gone
// from the store and from memory, and when it fails everything is as it was. `revoke-delete.test.ts` has how the
// rows and the writes of a project are found.
import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from './engine.js';
import type { RevokeProjectScopedTables } from './revoke-delete.js';
import { bootCoordinator, createSyncBackSinks } from './intent/bindings.js';
import type { WritePathCoordinator } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import { revokeProject } from './revoke.js';
import { createBaseTableSink } from './sync/base-table-sink.js';

type Row = Record<string, unknown>;
type Coordinator = WritePathCoordinator<Row, 'tasks'>;

const WS = asWorkspaceId('workspace-1');
const REVOKED = asProjectId('project-1');
const TABLES: RevokeProjectScopedTables = {
  tasks: { column: 'project_id', idColumn: 'id', kind: 'direct' },
};
const SCHEMA = {
  entities: { tasks: 'id' },
  sql: `CREATE TABLE tasks (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  title text
);
`,
};

const edit = (id: string, entityId: string) => ({
  auditLabel: 'task.edit',
  change: { title: 'mine' },
  entityId: asEntityId(entityId),
  entityTable: 'tasks' as const,
  op: 'update' as const,
  expectedRevision: 1,
  id: asIntentId(id),
  createdAt: 1,
});

/** A store with a task in each of two projects, the writes `ids` to them, and the server's answers. */
async function seed(writes: Readonly<Record<string, string>>) {
  const engine = await openEngine();
  const answers = new Map<string, PromiseWithResolvers<ServerResult<Row>>>();
  const answerOf = (id: string) => {
    const known = answers.get(id) ?? Promise.withResolvers<ServerResult<Row>>();
    answers.set(id, known);
    return known;
  };
  const coordinator: Coordinator = await bootCoordinator<Row, 'tasks'>({
    engine,
    schema: SCHEMA,
    submit: { submit: ({ id }) => answerOf(id).promise },
    workspaceId: WS,
  });
  await engine.exec(`INSERT INTO tasks VALUES
    ('1', '${WS}', '${REVOKED}', 'secret'), ('2', '${WS}', 'project-2', 'kept');`);
  for (const [id, entityId] of Object.entries(writes)) await coordinator.emit(edit(id, entityId));
  return {
    answer: (id: string, result: ServerResult<Row>) => answerOf(id).resolve(result),
    coordinator,
    engine,
  };
}

const revoke = (
  engine: PgliteEngine,
  coordinator: Coordinator,
  scopedTables: RevokeProjectScopedTables = TABLES
) => revokeProject({ coordinator, engine, projectId: REVOKED, scopedTables });

const ids = async (
  engine: PgliteEngine,
  table: 'statebloom_intents' | 'tasks'
): Promise<string[]> =>
  (await engine.query<{ id: string }>(`SELECT id FROM ${table} ORDER BY id`)).rows.map(
    (row) => row.id
  );
const pending = (coordinator: Pick<Coordinator, 'snapshot'>) =>
  coordinator
    .snapshot()
    .intents.map((it) => it.id)
    .sort();
const conflictOver = (id: string, project: string): ServerResult<Row> => ({
  serverRevision: 5,
  serverValue: { id, project_id: project, title: 'secret' },
  kind: 'conflict',
});

describe('revokeProject on an open store', () => {
  it('removes the rows, the unsent writes and the conflicts of the project alone', async () => {
    const { answer, coordinator, engine } = await seed({ conflicted: '1', other: '2' });
    answer('conflicted', conflictOver('1', REVOKED));
    answer('other', conflictOver('2', 'project-2'));
    await coordinator.flush();
    await coordinator.emit(edit('unsent', '1'));
    expect(coordinator.listConflicts()).toHaveLength(2);

    await revoke(engine, coordinator);

    expect(await ids(engine, 'tasks')).toEqual(['2']);
    expect(await ids(engine, 'statebloom_intents')).toEqual(['other']);
    expect(pending(coordinator)).toEqual(['other']);
    expect(coordinator.listConflicts().map((it) => it.intentId)).toEqual(['other']);
    expect(coordinator.syncState().pending).toBe(0);
    await engine.close();
  });

  it('deletes the writes to the project itself once the feed has taken its row away', async () => {
    const engine = await openEngine();
    const coordinator = await bootCoordinator<Row, 'projects'>({
      engine,
      schema: {
        entities: { projects: 'id' },
        sql: 'CREATE TABLE projects (\n  id text PRIMARY KEY\n);\n',
      },
      submit: { submit: async () => ({ kind: 'reject' }) },
      workspaceId: WS,
    });
    const rename = (id: string, project: string) =>
      coordinator.emit({ ...edit(id, project), entityTable: 'projects' });
    await rename('refused', REVOKED);
    await coordinator.flush();
    await rename('unsent', REVOKED);
    await rename('other', 'project-2');

    await revokeProject({
      coordinator,
      engine,
      projectId: REVOKED,
      scopedTables: { projects: { idColumn: 'id', kind: 'self' } },
    });

    expect(pending(coordinator)).toEqual(['other']);
    expect(await ids(engine, 'statebloom_intents')).toEqual(['other']);
    expect(coordinator.listRejects()).toEqual([]);
    await engine.close();
  });

  it('drops the links of the project from memory too, with the writes to them', async () => {
    const engine = await openEngine();
    const coordinator = await bootCoordinator<Row, 'links'>({
      engine,
      schema: {
        entities: { links: 'id' },
        sql: `${SCHEMA.sql}
CREATE TABLE links (
  id text PRIMARY KEY,
  from_id text NOT NULL,
  to_id text NOT NULL,
  revision integer NOT NULL,
  title text
);
`,
      },
      submit: { submit: async () => ({ kind: 'reject' }) },
      workspaceId: WS,
    });
    await engine.exec(`INSERT INTO tasks VALUES
      ('1', '${WS}', '${REVOKED}', 'secret'), ('2', '${WS}', 'project-2', 'kept');`);
    const sink = createSyncBackSinks(
      createBaseTableSink(engine, [{ columns: ['from_id', 'to_id', 'title'], table: 'links' }]),
      [{ coordinator, baseTable: 'links' }]
    );
    const link = (id: string, to: string) =>
      ({ op: 'upsert', row: { from_id: '2', id, revision: 1, title: id, to_id: to } }) as const;
    await sink.applyChanges('links', [link('crossing', '1'), link('kept', '2')]);
    for (const id of ['crossing', 'kept']) {
      await coordinator.emit({ ...edit(`edit of ${id}`, id), entityTable: 'links' });
    }

    await revokeProject({
      coordinator,
      engine,
      projectId: REVOKED,
      scopedTables: {
        ...TABLES,
        links: {
          columns: ['from_id', 'to_id'],
          idColumn: 'id',
          kind: 'pivot-endpoints',
          pivot: { idColumn: 'id', projectColumn: 'project_id', table: 'tasks' },
        },
      },
    });

    const { base } = coordinator.snapshot();
    expect([...base.values()].map((row) => row.entityId)).toEqual(['kept']);
    expect(pending(coordinator)).toEqual(['edit of kept']);
    await engine.close();
  });

  it('drops a write whose integer id was spelled in another way than the column prints it', async () => {
    const engine = await openEngine();
    const sent: string[] = [];
    const coordinator: Coordinator = await bootCoordinator<Row, 'tasks'>({
      engine,
      schema: {
        entities: { tasks: 'id' },
        sql: 'CREATE TABLE tasks (\n  id integer PRIMARY KEY,\n  project_id text\n);\n',
      },
      submit: {
        async submit({ id }) {
          sent.push(id);
          return { kind: 'reject' };
        },
      },
      workspaceId: WS,
    });
    await engine.exec(`INSERT INTO tasks VALUES (8, '${REVOKED}');`);
    await coordinator.emit(edit('edit of 8', '08'));

    await revoke(engine, coordinator);
    await coordinator.flush();

    expect(pending(coordinator)).toEqual([]);
    expect(sent).toEqual([]);
    await engine.close();
  });

  it('leaves everything when it fails, and can be asked again', async () => {
    const { coordinator, engine } = await seed({ kept: '2', revoked: '1' });
    await engine.exec(
      `CREATE TABLE pins (id text REFERENCES tasks); INSERT INTO pins VALUES ('1');`
    );
    await expect(revoke(engine, coordinator)).rejects.toThrow(/pins/);
    expect(await ids(engine, 'tasks')).toEqual(['1', '2']);
    expect(await ids(engine, 'statebloom_intents')).toEqual(['kept', 'revoked']);
    expect(pending(coordinator)).toEqual(['kept', 'revoked']);

    await engine.exec('DROP TABLE pins;');
    await revoke(engine, coordinator);
    expect(await ids(engine, 'statebloom_intents')).toEqual(['kept']);
    expect(pending(coordinator)).toEqual(['kept']);
    await engine.close();
  });

  it.each<[string, RevokeProjectScopedTables]>([
    ['table', { projects: { idColumn: 'id', kind: 'self' } }],
    ['column', { tasks: { column: 'project', idColumn: 'id', kind: 'direct' } }],
  ])('rejects a map with a %s the store lacks, and deletes nothing', async (_, scopedTables) => {
    const { coordinator, engine } = await seed({ revoked: '1' });
    await expect(revoke(engine, coordinator, scopedTables)).rejects.toThrow(/does not exist/);
    expect(await ids(engine, 'tasks')).toEqual(['1', '2']);
    expect(pending(coordinator)).toEqual(['revoked']);
    await engine.close();
  });

  it('keeps the conflict of a table that belongs to no project', async () => {
    const engine = await openEngine();
    const coordinator = await bootCoordinator<Row, 'labels'>({
      engine,
      schema: {
        entities: { labels: 'id' },
        sql: `${SCHEMA.sql}\nCREATE TABLE labels (\n  id text PRIMARY KEY\n);\n`,
      },
      submit: {
        submit: async () => ({ serverRevision: 5, serverValue: { id: 'l' }, kind: 'conflict' }),
      },
      workspaceId: WS,
    });
    await coordinator.emit({ ...edit('label', 'l'), entityTable: 'labels' });
    await coordinator.flush();

    await revokeProject({ coordinator, engine, projectId: REVOKED, scopedTables: TABLES });

    expect(coordinator.listConflicts().map((it) => it.intentId)).toEqual(['label']);
    expect(await ids(engine, 'statebloom_intents')).toEqual(['label']);
    await engine.close();
  });

  it('stores the late answer to a write sent before it without the row of the project', async () => {
    const { answer, coordinator, engine } = await seed({ kept: '2' });
    const flushing = coordinator.flush();
    await expect.poll(() => coordinator.snapshot().intents[0]?.status).toBe('pending');
    await revoke(engine, coordinator);
    answer('kept', conflictOver('2', REVOKED));
    await flushing;

    expect(coordinator.listRejects()).toMatchObject([{ intentId: 'kept', reason: 'refused' }]);
    expect(coordinator.listConflicts()).toEqual([]);
    const { rows } = await engine.query('SELECT conflict_snapshot FROM statebloom_intents');
    expect(rows).toEqual([{ conflict_snapshot: null }]);
    await engine.close();
  });

  it('stores without the row of the project a conflict that was listed while it ran', async () => {
    const { answer, coordinator, engine } = await seed({});
    await coordinator.emit({ ...edit('create', '3'), expectedRevision: 0, op: 'create' });
    answer('create', { kind: 'reject' });
    await coordinator.flush();
    // A task of another project that names the revoked one.
    const theirs = { id: '3', project_id: 'project-2', title: REVOKED };
    await coordinator.applySync('tasks', asEntityId('3'), theirs, 1);
    let late: Promise<void> | undefined;
    const during: PgliteEngine = {
      ...engine,
      transaction(fn) {
        late = coordinator.emit(edit('late', '3'));
        expect(coordinator.listConflicts().map((it) => it.intentId)).toEqual(['late']);
        return engine.transaction(fn);
      },
    };
    await revoke(during, coordinator);
    await late;

    expect(coordinator.listConflicts()).toEqual([]);
    expect(coordinator.listRejects().map((it) => it.intentId)).toContain('late');
    const { rows } = await engine.query(
      `SELECT status, conflict_snapshot FROM statebloom_intents WHERE id = 'late'`
    );
    expect(rows).toEqual([{ conflict_snapshot: null, status: 'rejected' }]);
    await engine.close();
  });

  it.each<[string, { comments?: string; tasks?: string }]>([
    ['takes writes', { comments: 'id', tasks: 'id' }],
    ['takes none', { tasks: 'id' }],
    ['is in a store without writes', {}],
  ])(
    'refuses changes to a table that may lack rows of another project, until a snapshot: one that %s',
    async (_, entities) => {
      const engine = await openEngine();
      const coordinator = await bootCoordinator<Row, string>({
        engine,
        schema: {
          entities: entities as Record<string, string>,
          sql: `${SCHEMA.sql}
CREATE TABLE comments (
  id text PRIMARY KEY,
  revision integer NOT NULL,
  task_id text
);
`,
        },
        submit: { submit: () => new Promise(() => {}) },
        workspaceId: WS,
      });
      await engine.exec(`INSERT INTO tasks VALUES ('2', '${WS}', 'project-2', 'kept');`);
      const sink = createSyncBackSinks(
        createBaseTableSink(engine, [{ columns: ['task_id'], table: 'comments' }]),
        Object.keys(entities).map((baseTable) => ({ coordinator, baseTable })),
        coordinator
      );
      const comment = (id: string, task: string) =>
        ({ op: 'upsert', row: { id, revision: 1, task_id: task } }) as const;
      const revokeAll = () =>
        revokeProject({
          coordinator,
          engine,
          projectId: REVOKED,
          scopedTables: {
            ...TABLES,
            comments: {
              column: 'task_id',
              idColumn: 'comments' in entities ? 'id' : null,
              kind: 'via-pivot',
              pivot: { idColumn: 'id', projectColumn: 'project_id', table: 'tasks' },
            },
          },
        });
      const left = async () =>
        (await engine.query<{ id: string }>('SELECT id FROM comments ORDER BY id')).rows.map(
          (row) => row.id
        );

      await sink.applyChanges('comments', [comment('a', '2')]);
      await revokeAll();
      await sink.applyChanges('comments', [comment('b', '3')]); // its task has not arrived
      await revokeAll();
      expect(await left()).toEqual(['a']);

      await expect(sink.applyChanges('comments', [comment('c', '2')])).rejects.toThrow(/snapshot/);
      expect(await left()).toEqual(['a']);
      const snapshot = [comment('a', '2'), comment('b', '3'), comment('c', '2')];
      await sink.applyChanges('comments', [{ op: 'reset' }, ...snapshot, { op: 'snapshot-end' }]);
      await sink.applyChanges('comments', [comment('d', '2')]);
      expect(await left()).toEqual(['a', 'b', 'c', 'd']);
      await engine.close();
    }
  );
});
