// The one function that stores what the coordinator does: what a step costs, whom it tells, and that
// nothing else writes `intents`.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from '../engine.js';
import { evictProject, revokeWorkspace } from '../revoke.js';
import { StorageFlushError } from '../storage-flush-error.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import type { RowChange } from '../sync/sync-source.js';
import { bootCoordinator, createSyncBackSink } from './bindings.js';
import { internalsOf, type Committed } from './coordinator.js';
import type { NewIntent, ServerResult } from './machine.js';
import { createPgliteIntentPersistence } from './store.js';

interface Row {
  project_id?: string;
  title: string;
}

const WS = asWorkspaceId('workspace-1');
const SCHEMA = {
  entities: { tasks: 'id' },
  sql: `CREATE TABLE tasks (
  id text PRIMARY KEY,
  workspace_id text,
  project_id text,
  revision integer NOT NULL,
  title text
);
`,
  version: 1,
};
const PROJECTS = { tasks: { column: 'project_id', idColumn: 'id', kind: 'direct' } } as const;

const row = (id: string, revision: number): RowChange => ({
  op: 'upsert',
  row: { id, project_id: 'project-1', revision, title: 'synced', workspace_id: WS },
});
let ts = 0;
const write = (
  id: string,
  entityId: string,
  more: Partial<NewIntent<Row, 'tasks'>> = {}
): NewIntent<Row, 'tasks'> => ({
  auditLabel: 'task.edit',
  change: { title: id },
  entityId: asEntityId(entityId),
  entityTable: 'tasks',
  expectedRevision: 1,
  id: asIntentId(id),
  ts: (ts += 1),
  ...more,
});
const ACK: ServerResult<Row> = { rebaseSiblings: true, serverRevision: 2, type: 'ack' };

afterEach(() => {
  vi.restoreAllMocks();
});

/** A store whose statements, transactions and flushes are counted, and whose answers the test gives. */
async function setup() {
  const engine = await openEngine({ dataDir: 'memory://' });
  const flush = vi.spyOn(PGlite.prototype, 'syncToFs');
  const count = { statements: 0, transactions: 0 };
  const counted: PgliteEngine = {
    ...engine,
    exec(sql) {
      count.statements += 1;
      return engine.exec(sql);
    },
    query(sql, params) {
      count.statements += 1;
      return engine.query(sql, params);
    },
    transaction(fn) {
      count.transactions += 1;
      return engine.transaction((tx) =>
        fn({
          ...tx,
          query(sql, params) {
            count.statements += 1;
            return tx.query(sql, params);
          },
        })
      );
    },
  };
  let received = Promise.withResolvers<void>();
  let answer = Promise.withResolvers<ServerResult<Row>>();
  const c = await bootCoordinator<Row, 'tasks'>({
    engine: counted,
    schema: SCHEMA,
    submit: {
      submit: () => {
        received.resolve();
        return answer.promise;
      },
    },
    userId: 'user-1',
    workspaceId: WS,
  });
  await c.flush();
  const sink = createSyncBackSink<Row>(
    createBaseTableSink(counted, [
      { columns: ['workspace_id', 'project_id', 'title'], table: 'tasks' },
    ]),
    c,
    { overlayTable: 'tasks' }
  );
  const told: Committed[] = [];
  internalsOf(c).onCommit((committed) => told.push(committed));
  /** `[statements, transactions, flushes]` of `run`. */
  async function cost(run: () => Promise<unknown>): Promise<[number, number, number]> {
    Object.assign(count, { statements: 0, transactions: 0 });
    flush.mockClear();
    await run();
    return [count.statements, count.transactions, flush.mock.calls.length];
  }
  let flushing = Promise.resolve();
  return {
    c,
    cost,
    engine: counted,
    /** Starts a flush and resolves once the server has the write. */
    async send() {
      received = Promise.withResolvers();
      answer = Promise.withResolvers();
      flushing = c.flush();
      await received.promise;
    },
    async settle(result: ServerResult<Row>) {
      answer.resolve(result);
      await flushing;
    },
    sink,
    told,
  };
}

describe('the cost of a step', () => {
  it('in statements, transactions and flushes', async () => {
    const { c, cost, engine, send, settle, sink } = await setup();
    const costs: Record<string, readonly [number, number, number]> = {};
    costs['a batch of 3 rows'] = await cost(() =>
      sink.applyChanges('tasks', [row('a', 1), row('b', 1), row('c', 1)])
    );
    costs['an emit'] = await cost(() => c.emit(write('i1', 'a')));
    costs['an emit that replaces an unsent write'] = await cost(() => c.emit(write('i2', 'a')));
    costs['a collection'] = await cost(() => c.gc());
    costs['a claim'] = await cost(send);
    await c.emit(write('i3', 'a', { change: { project_id: 'project-1' } }));
    costs['an ack that rebases a later write'] = await cost(() => settle(ACK));
    costs['a batch that takes over a confirmed write'] = await cost(() =>
      sink.applyChanges('tasks', [row('a', 2)])
    );
    await send();
    costs['a refusal'] = await cost(() => settle({ type: 'reject' }));
    costs['a dismissal'] = await cost(() => c.acknowledgeReject(asIntentId('i3')));

    expect(costs).toEqual({
      'a batch of 3 rows': [3, 1, 2],
      'a batch that takes over a confirmed write': [2, 1, 2],
      'a claim': [1, 0, 1],
      'a collection': [1, 0, 1],
      'a dismissal': [1, 0, 1],
      'a refusal': [1, 0, 1],
      'an ack that rebases a later write': [1, 0, 1],
      'an emit': [1, 0, 1],
      'an emit that replaces an unsent write': [1, 0, 1],
    });
    await engine.close();
  });
});

describe('the listener of the coordinator', () => {
  it('is told of each step once it is stored, with the entities and their tables', async () => {
    const { c, engine, send, settle, sink, told } = await setup();
    const next = () => told.splice(0);
    const a = { id: 'a', table: 'tasks' };

    await sink.applyChanges('tasks', [row('a', 1), { key: { id: 'b' }, op: 'delete' }]);
    expect(next()).toEqual([
      { entities: [a, { id: 'b', table: 'tasks' }], tables: [], transition: 'sync' },
    ]);
    const emitted = c.emit(write('i1', 'a'));
    expect(next()).toEqual([]);
    await emitted;
    expect(next()).toEqual([{ entities: [a], tables: [], transition: 'emit', write: 'i1' }]);
    await send();
    expect(next()).toEqual([{ entities: [a], tables: [], transition: 'claim' }]);
    await settle({ type: 'reject' });
    expect(next()).toEqual([{ entities: [a], tables: [], transition: 'answer' }]);
    await c.acknowledgeReject(asIntentId('i1'));
    expect(next()).toEqual([{ entities: [a], tables: [], transition: 'dismiss' }]);
    // A reset can change rows the batch does not name.
    await sink.applyChanges('tasks', [{ op: 'reset' }, row('c', 1)]);
    expect(next()).toEqual([
      { entities: [{ id: 'c', table: 'tasks' }], tables: ['tasks'], transition: 'sync' },
    ]);
    await evictProject({
      coordinator: c,
      engine,
      projectId: asProjectId('project-1'),
      scopedTables: PROJECTS,
    });
    expect(next()).toEqual([
      { entities: [{ id: 'c', table: 'tasks' }], tables: 'all', transition: 'evict' },
    ]);
    await revokeWorkspace({
      coordinator: c,
      engine,
      schema: SCHEMA,
      scopedTables: { tasks: 'workspace_id' },
      workspaceId: WS,
    });
    expect(next()).toEqual([{ entities: [], tables: 'all', transition: 'discard' }]);
    await engine.close();
  });

  it('is told nothing of a step that was not stored', async () => {
    const { c, engine, told } = await setup();
    await engine.exec("ALTER TABLE intents ADD CONSTRAINT full_disk CHECK (id <> 'i1');");
    await expect(c.emit(write('i1', 'a'))).rejects.toThrow('full_disk');
    expect(told).toEqual([]);
    await engine.close();
  });
});

describe('an insert whose flush failed', () => {
  const failingAfter = (engine: PgliteEngine, stores: boolean): PgliteEngine => ({
    ...engine,
    async query<Row>(sql: string, params?: ReadonlyArray<unknown>) {
      if (!sql.includes('INSERT INTO intents')) return engine.query<Row>(sql, params);
      if (stores) await engine.query(sql, params);
      throw new StorageFlushError(new Error('QuotaExceededError'));
    },
  });

  // `opfs-ahp://` writes each file as PGlite does, so a flush can fail with the commit in storage.
  it.each([
    { outcome: 'resolves when storage has it', stores: true },
    { outcome: 'rejects when storage does not', stores: false },
  ])('$outcome', async ({ stores }) => {
    const { engine } = await setup();
    const { expectedRevision, ...intent } = write('i1', 'a');
    const written = createPgliteIntentPersistence<Row>(
      failingAfter(engine, stores),
      WS,
      SCHEMA.entities
    ).write([{ intent: { ...intent, expectedRevision, status: 'queued' }, op: 'insert' }]);

    if (stores) await expect(written).resolves.toBeUndefined();
    else await expect(written).rejects.toMatchObject({ name: 'StorageFlushError' });
    await engine.close();
  });
});

describe('the places that write `intents`', () => {
  const src = new URL('../', import.meta.url);
  const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !/\.test\.ts$|^(?:__fixtures__|test)\//.test(file))
    .map((file) => ({ file, text: readFileSync(new URL(file, src), 'utf8') }));
  const filesWith = (pattern: RegExp): string[] =>
    sources
      .filter(({ text }) => pattern.test(text))
      .map(({ file }) => file)
      .sort();

  it('are the persistence, the revocations, the quarantine and the schema', () => {
    const sql =
      /\b(?:INSERT INTO|UPDATE|DELETE FROM|TRUNCATE|(?:CREATE|ALTER|DROP) TABLE) "?intents\b/;
    expect(filesWith(sql)).toEqual([
      'evict.ts', // a project's revocation, in one transaction with the rows
      'intent/quarantine.ts', // a row a boot cannot read
      'intent/store.ts', // the persistence, and a boot's delete of replaced writes
      'intent/table.ts', // the library's own DDL
    ]);
    // Named through a variable: the workspace revocation, and the wipe and takeover.
    expect(filesWith(/\bintents: 'workspace_id'/)).toEqual(['evict.ts']);
    expect(filesWith(/\bINTENTS_TABLE\]/)).toEqual(['schema-loader.ts']);
  });

  it('reach the persistence through the coordinator alone', () => {
    expect(filesWith(/\bpersistence\.write\(/)).toEqual(['intent/coordinator.ts']);
  });
});
