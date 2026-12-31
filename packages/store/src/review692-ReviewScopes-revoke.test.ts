// @vitest-environment node
// Throwaway probes of the review of #692 (ReviewScopes). Not for the repository.
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openEngine, type PgliteEngine } from './engine.js';
import type { WritePathCoordinator } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import type { StoreEvent, StoreRequest } from './protocol.js';
import { runStoreCore } from './run-store-core.js';
import { createStoreCore } from './store-core.js';
import { flushAsync } from './test/wait.js';

type Row = Record<string, unknown>;
type Table = 'comments' | 'entries' | 'tasks';
const WS = '7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b';

const SCHEMA = {
  entities: { comments: 'id', entries: 'id', tasks: 'id' },
  sql: `CREATE TABLE tasks (
  id integer PRIMARY KEY,
  workspace_id uuid,
  project_id integer,
  task_id integer,
  title text,
  revision integer NOT NULL
);

CREATE TABLE comments (
  id integer PRIMARY KEY,
  workspace_id uuid,
  task_id integer,
  title text,
  revision integer NOT NULL
);

CREATE TABLE entries (
  id integer PRIMARY KEY,
  workspace_id uuid,
  project_id integer,
  task_id integer,
  title text,
  revision integer NOT NULL
);
`,
} as const;

const open: PgliteEngine[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.allSettled(open.splice(0).map((it) => it.close()));
});

async function store() {
  const verdicts = new Map<string, ServerResult<Row> | Promise<ServerResult<Row>>>();
  const sent: string[] = [];
  const waiting = new Map<string, (event: StoreEvent) => void>();
  let coordinator!: WritePathCoordinator<Row, Table>;
  let engine!: PgliteEngine;
  let next = 0;
  const createCore = createStoreCore<Row, Table>({
    openEngine: async () => {
      engine = await openEngine();
      open.push(engine);
      return engine;
    },
    projections: [
      {
        kind: 'coordinator',
        name: 'capture',
        project(it: WritePathCoordinator<Row, Table>) {
          coordinator = it;
          return { count: 0, rows: [], start: 0 };
        },
        rowEq: () => true,
        tables: [],
      },
    ],
    schema: SCHEMA,
    scheduleRetry: () => {},
    submit: () => ({
      submit: async ({ id }) => {
        sent.push(id);
        return verdicts.get(id) ?? new Promise(() => {});
      },
    }),
    tables: {
      comments: {
        columns: ['title'],
        project: { column: 'task_id', through: 'tasks' },
        workspace: 'workspace_id',
      },
      entries: {
        columns: ['title', 'task_id'],
        project: { column: 'project_id' },
        workspace: 'workspace_id',
      },
      tasks: {
        columns: ['title', 'task_id'],
        project: { column: 'project_id' },
        workspace: 'workspace_id',
      },
    },
  });
  const handle = runStoreCore(createCore, (event) => {
    if (event.requestId === undefined) return;
    if (event.kind === 'error' && event.context?.['request'] === 'sync') return;
    waiting.get(event.requestId)?.(event);
  });
  const ask = (req: StoreRequest): Promise<StoreEvent> => {
    const requestId = `r${(next += 1)}`;
    const { promise, resolve } = Promise.withResolvers<StoreEvent>();
    waiting.set(requestId, resolve);
    handle({ ...req, requestId });
    return promise;
  };
  await ask({ kind: 'boot', userId: 'a', workspaceId: asWorkspaceId(WS) });
  await ask({ kind: 'subscribe', params: {}, projection: 'capture', subscriptionId: 'capture' });
  return {
    ask,
    coordinator,
    engine,
    emit: (
      id: string,
      table: Table,
      entityId: number,
      op: 'create' | 'update',
      change: Row
    ): Promise<StoreEvent> =>
      ask({
        kind: 'emit',
        spec: {
          auditLabel: 'row.write',
          change,
          createdAt: 1,
          entityId: String(entityId),
          entityTable: table,
          expectedRevision: op === 'create' ? 0 : 1,
          id,
          op,
        },
      }),
    ids: async (table: string) =>
      (await engine.query<{ id: string }>(`SELECT id::text AS id FROM ${table} ORDER BY id`)).rows.map(
        (it) => it.id
      ),
    revoke: (project: number) =>
      ask({ kind: 'revokeProject', scope: { projectId: asProjectId(String(project)) } }),
    sent,
    sync: (table: Table, ...rows: Row[]) =>
      ask({
        changes: rows.map((row) => ({ op: 'upsert' as const, row: { revision: 1, ...row } })),
        kind: 'sync',
        table,
      }),
    verdicts,
  };
}

const conflict = (serverValue: Row): ServerResult<Row> => ({
  kind: 'conflict',
  serverRevision: 5,
  serverValue,
});

/** Task 1 of project 1, tasks 2 and 3 of project 2. With `hasConflict`, an unrelated conflict on task 3. */
async function withTasks(hasConflict: boolean) {
  const it = await store();
  await it.sync(
    'tasks',
    { id: 1, project_id: 1, title: 'secret', workspace_id: WS },
    { id: 2, project_id: 2, title: 'kept', workspace_id: WS },
    { id: 3, project_id: 2, title: 'kept', workspace_id: WS }
  );
  if (hasConflict) {
    it.verdicts.set('c', conflict({ id: 3, project_id: 2, revision: 5, title: 'theirs' }));
    await it.emit('c', 'tasks', 3, 'update', { title: 'mine' });
    await it.ask({ kind: 'flush' });
    expect(it.coordinator.listConflicts()).toHaveLength(1);
  }
  return it;
}

describe.each([false, true])('an unsent create of project 2, unrelated conflict: %s', (has) => {
  it('that names a task of project 1 in an undeclared column survives the revocation of 1', async () => {
    const it = await withTasks(has);
    const stored = await it.emit('entry', 'entries', 10, 'create', {
      project_id: 2,
      task_id: 1,
      title: 'unsent',
      workspace_id: WS,
    });
    expect(stored.kind).toBe('emitted');

    expect((await it.revoke(1)).kind).toBe('answered');

    expect(it.coordinator.snapshot().intents.map((i) => i.id)).toContain('entry');
    expect(await it.ids('statebloom_intents')).toContain('entry');
  });

  it('keeps the synced comments on a new task of project 2 whose parent task is of project 1', async () => {
    const it = await withTasks(has);
    await it.emit('task', 'tasks', 20, 'create', {
      project_id: 2,
      task_id: 1,
      title: 'unsent',
      workspace_id: WS,
    });
    await it.emit('comment', 'comments', 30, 'create', {
      task_id: 20,
      title: 'unsent too',
      workspace_id: WS,
    });
    await it.sync('comments', { id: 31, task_id: 20, title: 'kept', workspace_id: WS });

    expect((await it.revoke(1)).kind).toBe('answered');

    const intents = it.coordinator.snapshot().intents.map((i) => i.id);
    expect.soft(intents).toContain('task');
    expect.soft(intents).toContain('comment');
    expect.soft(await it.ids('comments')).toEqual(['31']);
  });
});

it('a workspace revocation leaves no row that the feed sent without its workspace', async () => {
  const it = await store();
  await it.sync('tasks', { id: 1, project_id: 1, title: 'secret' });
  expect(it.coordinator.project('tasks', asEntityId('1'))?.value['title']).toBe('secret');

  const answer = await it.ask({
    kind: 'revokeWorkspace',
    scope: { workspaceId: asWorkspaceId(WS) },
  });
  expect(answer.kind).toBe('answered');

  expect(it.coordinator.project('tasks', asEntityId('1'))).toBeUndefined();
  expect(await it.ids('tasks')).toEqual([]);
});

it('a comment on a task of which only a refused create is here goes with its project', async () => {
  const it = await store();
  it.verdicts.set('refused', { kind: 'reject' });
  await it.emit('refused', 'tasks', 5, 'create', { project_id: 2, title: 'mine', workspace_id: WS });
  await it.ask({ kind: 'flush' });
  expect(it.coordinator.listRejects()).toHaveLength(1);
  await it.sync('comments', { id: 9, task_id: 5, title: 'secret of 1', workspace_id: WS });
  expect((await it.revoke(1)).kind).toBe('answered');
  expect(await it.ids('comments')).toEqual([]);
});

it('a conflict on a row that is in no project stays when a project is revoked', async () => {
  const it = await store();
  await it.sync('tasks', { id: 1, project_id: null, title: 'inbox', workspace_id: WS });
  it.verdicts.set('c', conflict({ id: 1, project_id: null, revision: 5, title: 'theirs' }));
  await it.emit('c', 'tasks', 1, 'update', { title: 'mine' });
  await it.ask({ kind: 'flush' });
  expect(it.coordinator.listConflicts()).toHaveLength(1);
  await it.revoke(1);
  expect(it.coordinator.listConflicts().map((i) => i.intentId)).toEqual([asIntentId('c')]);
});

describe('signing out', () => {
  it('sends no further write once the store is closed, whatever the write on the wire gets', async () => {
    for (const verdict of ['ack', 'retry', 'throw'] as const) {
      const it = await store();
      const wire = Promise.withResolvers<ServerResult<Row>>();
      it.verdicts.set('one', wire.promise);
      await it.emit('one', 'tasks', 1, 'create', { project_id: 1, title: 'a', workspace_id: WS });
      await it.emit('two', 'tasks', 2, 'create', { project_id: 1, title: 'b', workspace_id: WS });
      void it.ask({ kind: 'flush' });
      await vi.waitFor(() => expect(it.sent).toEqual(['one']));
      expect((await it.ask({ kind: 'dispose' })).kind).toBe('closed');
      if (verdict === 'ack') wire.resolve({ kind: 'ack', rebaseSiblings: true, serverRevision: 1 });
      else if (verdict === 'retry') wire.resolve({ kind: 'retry', retryAfterMs: 1 });
      else wire.reject(new Error('gone'));
      for (let turn = 0; turn < 20; turn += 1) await flushAsync();
      expect(it.sent).toEqual(['one']);
      await expect(it.engine.query('SELECT 1')).rejects.toThrow();
      const { kind } = await it.ask({
        kind: 'subscribe',
        params: {},
        projection: 'capture',
        subscriptionId: 'late',
      });
      expect(kind).toBe('error');
    }
  });

  it('gives a second store in the same page nothing of the first', async () => {
    const first = await store();
    await first.sync('tasks', { id: 1, project_id: 1, title: 'secret', workspace_id: WS });
    await first.emit('one', 'tasks', 2, 'create', { project_id: 1, title: 'x', workspace_id: WS });
    void first.ask({ kind: 'dispose' });
    const second = await store();
    expect(await second.ids('tasks')).toEqual([]);
    expect(await second.ids('statebloom_intents')).toEqual([]);
    expect(second.coordinator.snapshot().base.size).toBe(0);
    expect(second.coordinator.snapshot().intents).toEqual([]);
  });
});

it('touches no browser storage', async () => {
  const touched: string[] = [];
  const spy = (name: string): object =>
    new Proxy(
      {},
      {
        get: (_target, key) => {
          touched.push(`${name}.${String(key)}`);
          throw new Error(`${name} was used`);
        },
      }
    );
  for (const name of ['indexedDB', 'localStorage', 'sessionStorage', 'caches']) {
    vi.stubGlobal(name, spy(name));
  }
  try {
    const it = await store();
    await it.sync('tasks', { id: 1, project_id: 1, title: 'secret', workspace_id: WS });
    await it.emit('one', 'tasks', 1, 'update', { title: 'mine' });
    await it.revoke(1);
    await it.ask({ kind: 'dispose' });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(touched).toEqual([]);
});
