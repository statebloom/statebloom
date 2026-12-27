// The record of a revocation: a store that stopped, or failed, once it was stored is finished by the
// next boot, on the tables the record names, before that boot reads a row or sends a write.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from './engine.js';
import type { EvictProjectScopedTables } from './evict.js';
import { bootCoordinator, wipeStore, type BootReport } from './intent/bindings.js';
import type { WritePathCoordinator } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import { recordRevocation } from './revocation.js';
import { evictProject, revokeWorkspace } from './revoke.js';
import { upgradeSchema, type ClientSchema } from './schema-loader.js';
import { Disk, type Files } from './test/disk.js';
import { watched } from './test/watched-engine.js';

type Row = Record<string, unknown>;

const WS = asWorkspaceId('workspace-1');
const REVOKED = asProjectId('project-1');
const TABLES: EvictProjectScopedTables = {
  tasks: { column: 'project_id', idColumn: 'id', kind: 'direct' },
};
const schema = (projectColumn: string, version: number): ClientSchema<'tasks'> => ({
  entities: { tasks: 'id' },
  sql: `CREATE TABLE tasks (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  ${projectColumn} text NOT NULL,
  title text
);
`,
  version,
});
const V1 = schema('project_id', 1);
/** Names the project another way, so its rows and the record's map no longer fit together. */
const V2 = schema('team_id', 2);

const edit = (id: string, entityId: string, change: Row = { title: 'mine' }) => ({
  auditLabel: 'task.edit',
  change,
  entityId: asEntityId(entityId),
  entityTable: 'tasks' as const,
  expectedRevision: 1,
  id: asIntentId(id),
  ts: 1,
});

interface BootOptions {
  answer?: ServerResult<Row>;
  onBootReport?: (report: BootReport) => void;
  sent?: string[];
  takeOver?: true;
  userId?: string;
}

const boot = (
  engine: PgliteEngine,
  of: ClientSchema<'tasks'>,
  { answer, onBootReport, sent = [], takeOver, userId = 'user-a' }: BootOptions = {}
) =>
  bootCoordinator<Row, 'tasks'>({
    engine,
    scheduleRetry: () => {},
    schema: of,
    submit: {
      async submit({ id }) {
        sent.push(id);
        return answer ?? { retryAfterMs: 1, type: 'retry' };
      },
    },
    userId,
    workspaceId: WS,
    ...(onBootReport === undefined ? {} : { onBootReport }),
    ...(takeOver === undefined ? {} : { takeOver }),
  });

/** A store with a task and an unsent edit of it in each of two projects. */
async function seed(engine: PgliteEngine): Promise<WritePathCoordinator<Row, 'tasks'>> {
  const coordinator = await boot(engine, V1);
  await engine.exec(`INSERT INTO tasks VALUES
    ('1', '${WS}', '${REVOKED}', 'secret'), ('2', '${WS}', 'project-2', 'kept');`);
  await coordinator.emit(edit('revoked', '1'));
  await coordinator.emit(edit('kept', '2'));
  return coordinator;
}

const evict = (engine: PgliteEngine, coordinator: WritePathCoordinator<Row>) =>
  evictProject({ coordinator, engine, projectId: REVOKED, scopedTables: TABLES });
const recordProject = (engine: PgliteEngine) =>
  recordRevocation(engine, { kind: 'project', projectId: REVOKED, scopedTables: TABLES });

const column = async (engine: PgliteEngine, sql: string): Promise<unknown[]> =>
  (await engine.query<{ value: unknown }>(sql)).rows.map((row) => row.value);
const records = (engine: PgliteEngine) =>
  column(engine, `SELECT key AS value FROM statebloom_meta WHERE key LIKE 'revoked%' ORDER BY key`);
const intents = (engine: PgliteEngine) =>
  column(engine, 'SELECT id AS value FROM intents ORDER BY id');
const tasks = (engine: PgliteEngine) => column(engine, 'SELECT id AS value FROM tasks ORDER BY id');

describe('a store stopped anywhere in a revocation', () => {
  /** Every distinct state of the disk while the project is evicted. */
  const states = new Set<Files>();
  beforeAll(async () => {
    const disk = new Disk();
    const inner = await disk.open();
    let at = (): void => {};
    const engine = watched(inner, () => at());
    const coordinator = await seed(engine);
    at = () => states.add(disk.files);
    disk.onFlush = async (write) => {
      at();
      await write();
      at();
    };
    await evict(engine, coordinator);
    at();
    await inner.close();
  });
  afterAll(() => states.clear());

  it.each([
    { name: 'the same schema', next: V1, upgradesFirst: false },
    { name: 'a schema that renames the project column', next: V2, upgradesFirst: false },
    { name: 'that schema, loaded by the application', next: V2, upgradesFirst: true },
  ])('is finished first by a boot with $name', async ({ next, upgradesFirst }) => {
    const seen = { finished: 0, recorded: 0, untouched: 0 };
    for (const files of states) {
      const inner = await new Disk(files).open();
      const isRecorded = (await records(inner)).length > 0;
      const isDone = !isRecorded && !(await intents(inner)).includes('revoked');
      const log: string[] = [];
      const engine = watched(inner, (sql) => {
        if (sql !== undefined) log.push(sql);
      });
      const submit = {
        async submit({ id }: { id: string }) {
          log.push(`submit ${id}`);
          return { retryAfterMs: 1, type: 'retry' } as const;
        },
      };
      if (upgradesFirst) await upgradeSchema(engine, next);
      const coordinator = await bootCoordinator<Row, 'tasks'>({
        engine,
        scheduleRetry: () => {},
        submit,
        userId: 'user-a',
        workspaceId: WS,
        ...(upgradesFirst ? { entities: next.entities } : { schema: next }),
      });
      await coordinator.flush();

      const sent = log.filter((entry) => entry.startsWith('submit'));
      if (isRecorded) {
        seen.recorded += 1;
        const reads = log.findIndex((sql) => /^SELECT value .*starts_with/s.test(sql));
        const finished = log.findIndex((sql) => /^DELETE FROM statebloom_meta .*starts/.test(sql));
        expect(reads).toBeGreaterThanOrEqual(0);
        expect(finished).toBeGreaterThan(reads);
        // Until the record is read, the boot has looked at the stamps and changed nothing.
        for (const sql of log.slice(0, reads)) {
          expect(sql).toMatch(/^SELECT (?:value FROM statebloom_meta|to_regclass)/);
        }
        // Until it is finished, no table is created or dropped, no log loaded and nothing sent. The
        // rows a snapshot had staged go with the project's.
        const rest =
          /^(?:CREATE|DROP(?!.* statebloom_staged_rows)|INSERT|UPDATE|submit)|SELECT .*audit_label/s;
        expect(log.slice(0, finished).filter((sql) => rest.test(sql))).toEqual([]);
        expect(log.findIndex((sql) => rest.test(sql))).toBeGreaterThan(finished);
      } else if (isDone) seen.finished += 1;
      else seen.untouched += 1;

      const left = isRecorded || isDone ? ['kept'] : ['kept', 'revoked'];
      expect(sent.sort()).toEqual(left.map((id) => `submit ${id}`));
      expect(await intents(inner)).toEqual(left);
      expect(await records(inner)).toEqual([]);
      if (next === V2) expect(await tasks(inner)).toEqual([]); // discarded, to be synced again
      else expect(await tasks(inner)).toEqual(left.length === 1 ? ['2'] : ['1', '2']);
      await inner.close();
    }
    expect(seen.recorded).toBeGreaterThan(0);
    expect(seen.finished).toBeGreaterThan(0);
    expect(seen.untouched).toBeGreaterThan(0);
  });
});

describe('the record of a revocation', () => {
  it('is gone once the revocation resolved', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const coordinator = await seed(engine);
    await evict(engine, coordinator);
    expect(await records(engine)).toEqual([]);
    expect(await intents(engine)).toEqual(['kept']);
    await engine.close();
  });

  it('stays when the deletion failed, and asking again or the next boot finishes it', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const coordinator = await seed(engine);
    await engine.exec(
      `CREATE TABLE pins (id text REFERENCES tasks); INSERT INTO pins VALUES ('1');`
    );
    await expect(evict(engine, coordinator)).rejects.toThrow(/pins/);
    expect(await records(engine)).toEqual([`revoked:project:${REVOKED}`]);
    expect(await intents(engine)).toEqual(['kept', 'revoked']);
    expect(coordinator.snapshot().intents).toHaveLength(2);

    // A boot that cannot finish it serves nothing.
    const sent: string[] = [];
    await expect(boot(engine, V1, { sent })).rejects.toThrow(/pins/);
    expect(sent).toEqual([]);
    expect(await records(engine)).toHaveLength(1);

    await engine.exec('DROP TABLE pins;');
    await evict(engine, coordinator);
    expect(await records(engine)).toEqual([]);
    expect(await intents(engine)).toEqual(['kept']);
    await engine.close();
  });

  it.each<[string, EvictProjectScopedTables]>([
    ['table', { projects: { idColumn: 'id', kind: 'self' } }],
    ['column', { tasks: { column: 'project', idColumn: 'id', kind: 'direct' } }],
  ])('is not stored for a map with a %s the store lacks', async (_, scopedTables) => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const coordinator = await seed(engine);
    await expect(
      evictProject({ coordinator, engine, projectId: REVOKED, scopedTables })
    ).rejects.toThrow(/does not exist/);
    await expect(
      revokeWorkspace({
        coordinator,
        engine,
        schema: V1,
        scopedTables: { tasks: 'workspace' },
        workspaceId: WS,
      })
    ).rejects.toThrow(/does not exist/);
    expect(await records(engine)).toEqual([]);
    await boot(engine, V1); // so no boot fails on it
    await engine.close();
  });

  it('is not made by a teardown, which keeps the unsent writes', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const coordinator = await seed(engine);
    await coordinator.evictWorkspace(WS);
    expect(await records(engine)).toEqual([]);
    const sent: string[] = [];
    await (await boot(engine, V1, { sent })).flush();
    expect(sent.sort()).toEqual(['kept', 'revoked']);
    await engine.close();
  });

  it('is dropped by a wipe and by a takeover, and kept for its own user by a refused boot', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    const coordinator = await seed(engine);
    await recordProject(engine);
    await expect(boot(engine, V1, { userId: 'user-b' })).rejects.toMatchObject({
      failure: 'store-owner',
    });
    expect(await records(engine)).toHaveLength(1);
    expect(await intents(engine)).toEqual(['kept', 'revoked']);

    const reports: BootReport[] = [];
    const onBootReport = (report: BootReport): void => void reports.push(report);
    await boot(engine, V1, { onBootReport, takeOver: true, userId: 'user-b' });
    expect(await records(engine)).toEqual([]);
    await recordProject(engine);
    await wipeStore({ coordinator, engine, schema: V1 });
    await boot(engine, V1, { onBootReport });
    expect(await records(engine)).toEqual([]);
    expect(reports.map((report) => report.revoked)).toEqual([[], []]);
    await engine.close();
  });

  it('is left alone by a boot of an older version of the application', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await seed(engine);
    await recordProject(engine);
    await engine.exec(`UPDATE statebloom_meta SET value = '9' WHERE key = 'schema_version';`);
    await expect(boot(engine, V1)).rejects.toMatchObject({ failure: 'schema-downgrade' });
    expect(await records(engine)).toHaveLength(1);
    expect(await intents(engine)).toEqual(['kept', 'revoked']);
    await engine.close();
  });
});

describe('a boot that finishes a revocation', () => {
  it('reports it, and finishes a project before the workspace that drops its table', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await seed(engine);
    await engine.exec(`
      CREATE TABLE old_notes (id text PRIMARY KEY, project_id text);
      UPDATE statebloom_meta SET value = '["old_notes","tasks"]' WHERE key = 'schema_tables';
    `);
    await recordRevocation(engine, {
      kind: 'project',
      projectId: REVOKED,
      scopedTables: { old_notes: { column: 'project_id', idColumn: 'id', kind: 'direct' } },
    });
    await recordRevocation(engine, {
      defined: ['tasks'],
      kind: 'workspace',
      scopedTables: { tasks: 'workspace_id' },
      workspaceId: WS,
    });
    const reports: BootReport[] = [];
    await boot(engine, V1, { onBootReport: (report) => reports.push(report) });
    expect(reports.map((report) => report.revoked)).toEqual([
      [
        { kind: 'project', projectId: REVOKED },
        { complete: true, kind: 'workspace', workspaceId: WS },
      ],
    ]);
    expect(await tasks(engine)).toEqual([]);
    expect(await intents(engine)).toEqual([]);
    await engine.close();
  });

  it('says when it kept a table that nothing accounts for', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await seed(engine);
    await engine.exec(`
      CREATE TABLE unknown (id text);
      DELETE FROM statebloom_meta WHERE key = 'schema_tables';
    `);
    await recordRevocation(engine, {
      defined: ['tasks'],
      kind: 'workspace',
      scopedTables: { tasks: 'workspace_id' },
      workspaceId: WS,
    });
    const reports: BootReport[] = [];
    await boot(engine, V1, { onBootReport: (report) => reports.push(report) });
    expect(reports[0]?.revoked).toEqual([{ complete: false, kind: 'workspace', workspaceId: WS }]);
    expect(await records(engine)).toEqual([]);
    await engine.close();
  });

  it('stores the late answer to a write sent before it without the row of the project', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await seed(engine);
    await engine.exec(`UPDATE intents SET status = 'pending' WHERE id = 'kept';`);
    await recordProject(engine);
    const answer: ServerResult<Row> = {
      currentRevision: 5,
      currentValue: { id: '2', project_id: REVOKED, title: 'secret' },
      type: 'conflict',
    };
    const coordinator = await boot(engine, V1, { answer });
    // The boot's own flush sends it.
    await vi.waitFor(() =>
      expect(coordinator.listRejects()).toMatchObject([{ intentId: 'kept', reason: 'refused' }])
    );
    expect(coordinator.listConflicts()).toEqual([]);
    expect(await column(engine, 'SELECT conflict_snapshot AS value FROM intents')).toEqual([null]);
    await engine.close();
  });
});
