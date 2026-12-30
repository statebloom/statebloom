// The one function that stores what the coordinator does: what a step costs, whom it tells, and that
// nothing else writes `statebloom_intents`.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from '../engine.js';
import { revokeProject, revokeWorkspace } from '../revoke.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import type { RowChange } from '../sync/sync-source.js';
import { bootCoordinator, createSyncBackSink } from './bindings.js';
import { internalsOf, type Committed } from './coordinator.js';
import type { NewIntent, ServerResult } from './machine.js';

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
};
const PROJECTS = { tasks: { column: 'project_id', idColumn: 'id', kind: 'direct' } } as const;

const row = (id: string, revision: number): RowChange => ({
  op: 'upsert',
  row: { id, project_id: 'project-1', revision, title: 'synced', workspace_id: WS },
});
let createdAt = 0;
const write = (
  id: string,
  entityId: string,
  more: Partial<NewIntent<Row, 'tasks'>> = {}
): NewIntent<Row, 'tasks'> => ({
  auditLabel: 'task.edit',
  change: { title: id },
  entityId: asEntityId(entityId),
  entityTable: 'tasks',
  op: 'update' as const,
  expectedRevision: 1,
  id: asIntentId(id),
  createdAt: (createdAt += 1),
  ...more,
});
const ACK: ServerResult<Row> = { rebaseSiblings: true, serverRevision: 2, kind: 'ack' };

/** A store whose statements and transactions are counted, and whose answers the test gives. */
async function setup() {
  const engine = await openEngine();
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
    workspaceId: WS,
  });
  const sink = createSyncBackSink<Row>(
    createBaseTableSink(counted, [
      { columns: ['workspace_id', 'project_id', 'title'], table: 'tasks' },
    ]),
    c,
    { baseTable: 'tasks' }
  );
  const told: Committed[] = [];
  internalsOf(c).onCommit((committed) => told.push(committed));
  /** `[statements, transactions]` of `run`. */
  async function cost(run: () => Promise<unknown>): Promise<[number, number]> {
    Object.assign(count, { statements: 0, transactions: 0 });
    await run();
    return [count.statements, count.transactions];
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
  it('in statements and transactions', async () => {
    const { c, cost, engine, send, settle, sink } = await setup();
    const costs: Record<string, readonly [number, number]> = {};
    costs['a batch of 3 rows'] = await cost(() =>
      sink.applyChanges('tasks', [row('a', 1), row('b', 1), row('c', 1)])
    );
    costs['an emit'] = await cost(() => c.emit(write('i1', 'a')));
    costs['an emit that replaces an unsent write'] = await cost(() => c.emit(write('i2', 'a')));
    costs['a collection'] = await cost(() => c.collectGarbage());
    costs['a claim'] = await cost(send);
    await c.emit(write('i3', 'a', { change: { project_id: 'project-1' } }));
    costs['an ack that rebases a later write'] = await cost(() => settle(ACK));
    costs['a batch that takes over a confirmed write'] = await cost(() =>
      sink.applyChanges('tasks', [row('a', 2)])
    );
    await send();
    costs['a refusal'] = await cost(() => settle({ kind: 'reject' }));
    costs['a dismissal'] = await cost(() => c.acknowledgeReject(asIntentId('i3')));

    expect(costs).toEqual({
      'a batch of 3 rows': [3, 1],
      'a batch that takes over a confirmed write': [2, 1],
      'a claim': [1, 0],
      'a collection': [1, 0],
      'a dismissal': [1, 0],
      'a refusal': [1, 0],
      'an ack that rebases a later write': [1, 0],
      'an emit': [1, 0],
      'an emit that replaces an unsent write': [1, 0],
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
    await settle({ kind: 'reject' });
    expect(next()).toEqual([{ entities: [a], tables: [], transition: 'answer' }]);
    await c.acknowledgeReject(asIntentId('i1'));
    expect(next()).toEqual([{ entities: [a], tables: [], transition: 'dismiss' }]);
    // A reset can change rows the batch does not name.
    await sink.applyChanges('tasks', [{ op: 'reset' }, row('c', 1)]);
    expect(next()).toEqual([
      { entities: [{ id: 'c', table: 'tasks' }], tables: ['tasks'], transition: 'sync' },
    ]);
    await revokeProject({
      coordinator: c,
      engine,
      projectId: asProjectId('project-1'),
      scopedTables: PROJECTS,
    });
    expect(next()).toEqual([
      { entities: [{ id: 'c', table: 'tasks' }], tables: 'all', transition: 'revoke' },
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
    await engine.exec(
      "ALTER TABLE statebloom_intents ADD CONSTRAINT full_store CHECK (id <> 'i1');"
    );
    await expect(c.emit(write('i1', 'a'))).rejects.toThrow('full_store');
    expect(told).toEqual([]);
    await engine.close();
  });
});

describe('the places that write `statebloom_intents`', () => {
  const src = new URL('../', import.meta.url);
  const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !/\.test\.ts$|^(?:__fixtures__|test)\//.test(file))
    .map((file) => ({ file, text: readFileSync(new URL(file, src), 'utf8') }));
  const filesWith = (pattern: RegExp): string[] =>
    sources
      .filter(({ text }) => pattern.test(text))
      .map(({ file }) => file)
      .sort();

  it('are the persistence, the revocations and the schema', () => {
    const sql =
      /\b(?:INSERT INTO|UPDATE|DELETE FROM|TRUNCATE|(?:CREATE|ALTER|DROP) TABLE) "?statebloom_intents\b/;
    expect(filesWith(sql)).toEqual([
      'intent/store.ts', // the persistence
      'revoke-delete.ts', // a project's revocation, in one transaction with the rows
    ]);
    // Named through a variable: the workspace revocation, and the library's own DDL.
    expect(filesWith(/\[INTENTS_TABLE\]: 'workspace_id'/)).toEqual(['revoke-delete.ts']);
    expect(filesWith(/\$\{INTENTS_TABLE\} \(/)).toEqual(['intent/table.ts']);
  });

  it('reach the persistence through the coordinator alone', () => {
    expect(filesWith(/\bpersistence\.write\(/)).toEqual(['intent/coordinator.ts']);
  });
});
