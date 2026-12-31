// Throwaway probes of the write chain (review of #692). Delete after the review.
import { afterEach, describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import { createQueryBuilder } from './client-db.js';
import { openEngine, type PgliteEngine } from './engine.js';
import { bootCoordinator, createSyncBackSinks } from './intent/bindings.js';
import type { WritePathCoordinator } from './intent/coordinator.js';
import type { NewIntent, ServerResult } from './intent/machine.js';
import { optimisticEntity } from './projection/entity-overlay.js';
import type { StoreEvent, StoreRequest } from './protocol.js';
import { revokeProject } from './revoke.js';
import { runStoreCore } from './run-store-core.js';
import { createStoreCore } from './store-core.js';
import { createBaseTableSink } from './sync/base-table-sink.js';
import type { RowChange } from './sync/sync-source.js';
import { watched } from './test/watched-engine.js';

interface Row {
  note?: string;
  project_id?: string;
  task_id?: string;
  title?: string;
  workspace_id?: string;
}
type Table = 'comments' | 'tasks';
type Write = NewIntent<Row, Table>;
const WS = asWorkspaceId('workspace-1');
const columns = (own: string): string => `
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  ${own} text NOT NULL,
  revision integer NOT NULL,
  title text,
  note text,
  deleted_at timestamptz
`;
const SCHEMA = {
  entities: { comments: { id: 'id', parent: { column: 'task_id', table: 'tasks' } }, tasks: 'id' },
  sql: `CREATE TABLE tasks (${columns('project_id')});\nCREATE TABLE comments (${columns('task_id')});\n`,
} as const;

let at = 0;
const write = (
  id: string,
  op: Write['op'],
  entityId: string,
  change: Row,
  more: Partial<Write> = {}
): Write => ({
  auditLabel: 'row.write',
  change,
  createdAt: (at += 1),
  entityId: asEntityId(entityId),
  entityTable: 'tasks',
  expectedRevision: op === 'create' ? 0 : 1,
  id: asIntentId(id),
  op,
  ...more,
});
const TASK = { project_id: 'project-1', workspace_id: WS };
const row = (id: string, revision: number, title: string): RowChange => ({
  op: 'upsert',
  row: { ...TASK, id, revision, title },
});
const ack = (serverRevision: number): ServerResult<Row> => ({
  kind: 'ack',
  rebaseSiblings: true,
  serverRevision,
});

const engines: PgliteEngine[] = [];
afterEach(async () => {
  for (const it of engines.splice(0)) await it.close();
});

async function open(submit: (it: Intent<Partial<Row>>) => Promise<ServerResult<Row>>) {
  const raw = await openEngine();
  engines.push(raw);
  const hook: { at?: ((sql: string) => void) | undefined } = {};
  const engine = watched(raw, (sql) => {
    if (sql !== undefined) hook.at?.(sql);
  });
  const errors: unknown[] = [];
  const coordinator = await bootCoordinator<Row, Table>({
    engine,
    onFlushError: (error) => errors.push(error),
    schema: SCHEMA,
    scheduleRetry: () => {},
    submit: { submit },
    workspaceId: WS,
  });
  const sink = createSyncBackSinks<Row>(
    createBaseTableSink(engine, [
      { columns: ['workspace_id', 'project_id', 'title', 'note'], table: 'tasks' },
      { columns: ['workspace_id', 'task_id', 'title', 'note'], table: 'comments' },
    ]),
    [
      { baseTable: 'tasks', coordinator },
      { baseTable: 'comments', coordinator },
    ]
  );
  const shown = async (table: Table) => {
    const qb = createQueryBuilder<object>();
    const parent = table === 'tasks' ? 'project_id' : 'task_id';
    const { parameters, sql } = qb
      .selectFrom(
        optimisticEntity(
          qb,
          {
            baseTable: table,
            passthroughTypes: {},
            scopeColumns: [
              { name: 'workspace_id', pgType: 'text' },
              { name: parent, pgType: 'text' },
            ],
          } as never,
          ['title', 'note']
        ).as('t')
      )
      .select(['t.id as id', 't.title as title'] as never)
      .compile();
    return (await raw.query<{ id: string; title: string }>(sql, parameters)).rows;
  };
  const stored = async () =>
    (
      await raw.query<{ id: string; status: string }>(
        'SELECT id, status FROM statebloom_intents ORDER BY id'
      )
    ).rows.map((it) => `${it.id} ${it.status}`);
  const logged = () =>
    coordinator
      .snapshot()
      .intents.map((it) => `${it.id} ${it.status}`)
      .sort();
  return { coordinator, engine, hook, logged, raw, shown, sink, stored };
}

describe('F1: an emit that fails after a sync step deleted the confirmed create of its entity', () => {
  async function ghost() {
    const store = await open(() => Promise.resolve(ack(1)));
    const { coordinator, hook, sink } = store;
    await coordinator.emit(write('made', 'create', '9', { ...TASK, title: 'secret' }));
    await coordinator.flush();
    // The feed says the row is gone. While that step is stored, the user edits it, with a character that
    // jsonb refuses.
    let edited: Promise<unknown> | undefined;
    hook.at = (sql) => {
      if (!sql.startsWith('DELETE FROM statebloom_intents WHERE id')) return;
      hook.at = undefined;
      edited = coordinator.emit(write('edit', 'update', '9', { note: '\u0000' })).then(
        () => 'stored',
        () => 'refused'
      );
    };
    await sink.applyChanges('tasks', [{ key: { id: '9' }, op: 'delete' }]);
    expect(await edited).toBe('refused');
    return store;
  }

  it('leaves the log and the database the same', async () => {
    const { logged, stored } = await ghost();
    expect(logged()).toEqual(await stored());
  });

  it('leaves nothing a revocation of its project does not take', async () => {
    const { coordinator, engine } = await ghost();
    await revokeProject({
      coordinator,
      engine,
      projectId: asProjectId('project-1'),
      scopedTables: {
        comments: {
          column: 'task_id',
          idColumn: 'id',
          kind: 'via-pivot',
          pivot: { idColumn: 'id', projectColumn: 'project_id', table: 'tasks' },
        },
        tasks: { column: 'project_id', idColumn: 'id', kind: 'direct' },
      },
    });
    expect(coordinator.project('tasks', asEntityId('9'))).toBeUndefined();
  });

  it('is gone from the log and the database after the next flush', async () => {
    const { coordinator, logged, stored } = await ghost();
    await coordinator.flush();
    expect([logged(), await stored()]).toEqual([[], []]);
  });

  it('is not stored again by a later edit, after the revocation', async () => {
    const { coordinator, engine, shown, stored } = await ghost();
    await revokeProject({
      coordinator,
      engine,
      projectId: asProjectId('project-1'),
      scopedTables: { tasks: { column: 'project_id', idColumn: 'id', kind: 'direct' } },
    });
    await coordinator.emit(write('later', 'update', '9', { note: 'x' }));
    expect({ shown: (await shown('tasks')).map((it) => it.title), stored: await stored() }).toEqual({
      shown: [],
      stored: ['later queued'],
    });
  });

  it('control: without the failing emit both hold', async () => {
    const { coordinator, logged, sink, stored } = await open(() => Promise.resolve(ack(1)));
    await coordinator.emit(write('made', 'create', '9', { ...TASK, title: 'secret' }));
    await coordinator.flush();
    await sink.applyChanges('tasks', [{ key: { id: '9' }, op: 'delete' }]);
    expect(logged()).toEqual(await stored());
    expect(coordinator.project('tasks', asEntityId('9'))).toBeUndefined();
  });
});

describe('F1 through runStoreCore', () => {
  /** `fillers`: the user requests waiting between the sync and the edit. */
  async function play(fillers: number) {
    const answers = new Map<string, (event: StoreEvent) => void>();
    const raw = await openEngine();
    engines.push(raw);
    let coordinator: WritePathCoordinator<Row, Table> | undefined;
    let page: unknown[] = [];
    const handle = runStoreCore(
      createStoreCore<Row, Table>({
        openEngine: async () => ({ ...raw, close: async () => {} }),
        projections: [
          {
            kind: 'coordinator',
            name: 'writes',
            project: (given: WritePathCoordinator<Row, Table>) => {
              coordinator = given;
              const rows = given.snapshot().intents.map((it) => it.change.title);
              return { count: rows.length, rows, start: 0 };
            },
            rowEq: (a: unknown, b: unknown) => a === b,
            tables: ['tasks'],
          },
        ],
        schema: SCHEMA,
        scheduleRetry: () => {},
        submit: () => ({ submit: () => Promise.resolve(ack(1)) }),
        tables: {
          comments: {
            columns: ['title', 'note'],
            overlay: {
              baseTable: 'comments',
              passthroughTypes: {},
              scopeColumns: [
                { name: 'workspace_id', pgType: 'text' },
                { name: 'task_id', pgType: 'text' },
              ],
            },
            project: { column: 'task_id', through: 'tasks' },
            workspace: 'workspace_id',
          },
          tasks: {
            columns: ['title', 'note'],
            overlay: {
              baseTable: 'tasks',
              passthroughTypes: {},
              scopeColumns: [
                { name: 'workspace_id', pgType: 'text' },
                { name: 'project_id', pgType: 'text' },
              ],
            },
            project: { column: 'project_id' },
            workspace: 'workspace_id',
          },
        },
      } as never),
      (event) => {
        if (event.kind === 'delta' && event.delta?.kind === 'reset') {
          page = [...event.delta.result.rows];
        }
        if (event.requestId !== undefined) answers.get(event.requestId)?.(event);
      }
    );
    let n = 0;
    const ask = (req: Record<string, unknown>): Promise<StoreEvent> => {
      const requestId = `r${(n += 1)}`;
      const { promise, resolve } = Promise.withResolvers<StoreEvent>();
      answers.set(requestId, resolve);
      handle({ ...req, requestId } as unknown as StoreRequest);
      return promise;
    };
    const booted = await ask({ kind: 'boot', userId: 'user', workspaceId: WS });
    expect(booted).toMatchObject({ kind: 'ready' });
    await ask({ kind: 'subscribe', params: {}, projection: 'writes', subscriptionId: 'writes' });
    const spec = write('made', 'create', '9', { ...TASK, title: 'secret' });
    expect(await ask({ kind: 'emit', spec })).toMatchObject({ kind: 'emitted' });
    await ask({ kind: 'flush' });
    // These reach the worker while it is busy, so all of them wait when it takes the next.
    const synced = ask({
      changes: [{ key: { id: '9' }, op: 'delete' }],
      kind: 'sync',
      table: 'tasks',
    });
    for (let i = 0; i < fillers; i += 1) void ask({ kind: 'unsubscribe', subscriptionId: 'none' });
    const edited = ask({
      kind: 'emit',
      spec: write('edit', 'update', '9', { note: '\u0000' }),
    });
    expect([(await synced).kind, (await edited).kind]).toEqual(['synced', 'error']);
    const { rows } = await raw.query<{ id: string }>('SELECT id FROM statebloom_intents');
    const logged = coordinator?.snapshot().intents.map((it) => it.id);
    const revoked = await ask({ kind: 'revokeProject', scope: { projectId: 'project-1' } });
    expect(revoked).toMatchObject({ kind: 'answered' });
    const held = coordinator?.project('tasks', asEntityId('9'))?.value.title;
    return { held, logged, page, stored: rows.map((it) => it.id) };
  }

  it.each([0, 31, 32, 33, 40])('holds nothing after the revocation, %i requests between', async (fillers) => {
    expect(await play(fillers)).toEqual({ held: undefined, logged: [], page: [], stored: [] });
  });

  it('whether the engine in memory lets another task run during a transaction', async () => {
    const raw = await openEngine();
    engines.push(raw);
    const { port1, port2 } = new MessageChannel();
    let isTaskRun = false;
    port1.onmessage = () => {
      isTaskRun = true;
      port1.close();
    };
    port2.postMessage(null);
    await raw.transaction(async (tx) => {
      for (let i = 0; i < 20; i += 1) await tx.query('SELECT 1');
    });
    expect(isTaskRun).toBe(false);
  });
});

describe('F2: a write claimed behind the refusal that refuses it', () => {
  it('is not sent, and its row says what the log says', async () => {
    const sent: string[] = [];
    let task = Promise.withResolvers<ServerResult<Row>>();
    const other = Promise.withResolvers<ServerResult<Row>>();
    const repeated = Promise.withResolvers<void>();
    const otherSent = Promise.withResolvers<void>();
    const { coordinator, hook, logged, shown, sink, stored } = await open(({ id }) => {
      sent.push(id);
      if (id === asIntentId('task')) {
        if (sent.length === 2) repeated.resolve();
        return task.promise;
      }
      if (id === asIntentId('other')) otherSent.resolve();
      return id === asIntentId('other') ? other.promise : Promise.resolve(ack(1));
    });
    // The server makes the task, and its answer is lost. The feed delivers the row.
    await coordinator.emit(write('task', 'create', '1', { ...TASK, title: 'task' }));
    task.reject(new Error('lost'));
    await coordinator.flush();
    task = Promise.withResolvers();
    await sink.applyChanges('tasks', [row('1', 1, 'task'), row('2', 1, 'two')]);
    await coordinator.emit(write('other', 'update', '2', { title: 'mine' }));
    await coordinator.emit(
      write(
        'comment',
        'create',
        '5',
        { task_id: '1', title: 'hello', workspace_id: WS },
        { entityTable: 'comments' }
      )
    );
    const first = coordinator.flush(); // repeats the task
    await repeated.promise;
    const second = coordinator.flush(); // sends the other write; the comment is next
    await otherSent.promise;
    expect(sent).toEqual(['task', 'task', 'other']);
    // The access to the task ends: the feed deletes it, and the server refuses the repeat. The other
    // request fails. Both arrive while the delete is stored.
    hook.at = (sql) => {
      if (!sql.startsWith('DELETE FROM "tasks" WHERE "id"')) return;
      hook.at = undefined;
      task.resolve({ kind: 'reject' });
      other.reject(new Error('lost'));
    };
    await sink.applyChanges('tasks', [{ key: { id: '1' }, op: 'delete' }]);
    await Promise.all([first, second]);

    const refused = coordinator.listRejects().map((it) => it.intentId);
    const status = (list: string[]) => list.find((it) => it.startsWith('comment'));
    expect({
      inLog: status(logged()),
      inStore: status(await stored()),
      refused,
      isCommentSent: sent.includes('comment'),
      shown: (await shown('comments')).map((it) => it.title),
    }).toEqual({
      inLog: 'comment rejected',
      inStore: 'comment rejected',
      refused: ['task', 'comment'],
      isCommentSent: false,
      shown: [],
    });
  });
});

describe('F3: a row deleted and made again in one batch', () => {
  /** A server of one row that checks the revision. */
  function server() {
    let held = { note: null as string | null, revision: 1, title: 'old' };
    return {
      held: () => held,
      put: (next: typeof held) => void (held = next),
      submit: async (it: Intent<Partial<Row>>): Promise<ServerResult<Row>> => {
        if (it.expectedRevision !== held.revision) {
          return { kind: 'conflict', serverRevision: held.revision, serverValue: { title: held.title } };
        }
        held = { ...held, ...(it.change as object), revision: held.revision + 1 };
        return ack(held.revision);
      },
    };
  }

  async function madeAgain(isOneBatch: boolean) {
    const net = server();
    const store = await open(net.submit);
    const { coordinator, sink } = store;
    await sink.applyChanges('tasks', [row('1', 1, 'old')]);
    await coordinator.emit(write('mine', 'update', '1', { title: 'mine' }));
    await coordinator.flush(); // at revision 2, which the feed has not delivered
    // Another client deletes the row and makes it again.
    net.put({ note: null, revision: 1, title: 'new' });
    const gone: RowChange = { key: { id: '1' }, op: 'delete' };
    if (isOneBatch) await sink.applyChanges('tasks', [gone, row('1', 1, 'new')]);
    else {
      await sink.applyChanges('tasks', [gone]);
      await sink.applyChanges('tasks', [row('1', 1, 'new')]);
    }
    return { ...store, net };
  }

  it('shows the new row of a snapshot after a reconnect', async () => {
    const net = server();
    const { coordinator, shown, sink } = await open(net.submit);
    await sink.applyChanges('tasks', [row('1', 1, 'old')]);
    await coordinator.emit(write('mine', 'update', '1', { title: 'mine' }));
    await coordinator.flush();
    await sink.applyChanges('tasks', [{ op: 'reset' }, row('1', 1, 'new'), { op: 'snapshot-end' }]);
    expect((await shown('tasks')).map((it) => it.title)).toEqual(['new']);
  });

  it('hides no row that was made again after the own delete', async () => {
    const net = server();
    const { coordinator, shown, sink } = await open(net.submit);
    await sink.applyChanges('tasks', [row('1', 1, 'old')]);
    await coordinator.emit(write('gone', 'delete', '1', {}));
    await coordinator.flush();
    await sink.applyChanges('tasks', [{ key: { id: '1' }, op: 'delete' }, row('1', 1, 'new')]);
    expect((await shown('tasks')).map((it) => it.title)).toEqual(['new']);
  });

  it.each([true, false])('shows the new row (one batch: %s)', async (isOneBatch) => {
    const { coordinator, shown } = await madeAgain(isOneBatch);
    expect((await shown('tasks')).map((it) => it.title)).toEqual(['new']);
    expect(coordinator.project('tasks', asEntityId('1'))?.value.title).toBe('new');
  });

  it.each([true, false])(
    'conflicts with an edit the page has not seen (one batch: %s)',
    async (isOneBatch) => {
      const { coordinator, net } = await madeAgain(isOneBatch);
      net.put({ note: null, revision: 2, title: 'theirs' }); // another client edits the new row
      const revision = coordinator.project('tasks', asEntityId('1'))?.revision ?? 0;
      expect(revision).toBe(1);
      await coordinator.emit(write('next', 'update', '1', { title: 'next' }));
      await coordinator.flush();
      expect({ conflicts: coordinator.listConflicts().length, title: net.held().title }).toEqual({
        conflicts: 1,
        title: 'theirs',
      });
    }
  );
});

describe('P4: a submit port that resolves without a verdict', () => {
  it('does not leave the write pending for good', async () => {
    let calls = 0;
    const { coordinator, sink } = await open(async () => {
      calls += 1;
      return calls === 1 ? (undefined as never) : ack(2);
    });
    await sink.applyChanges('tasks', [row('1', 1, 'old')]);
    await coordinator.emit(write('mine', 'update', '1', { title: 'mine' }));
    await coordinator.flush().catch(() => {});
    await coordinator.flush().catch(() => {});
    expect({ calls, pending: coordinator.syncState().pending }).toEqual({ calls: 2, pending: 0 });
  });
});
