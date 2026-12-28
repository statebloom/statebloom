// Ids are unique within a table and not across tables: task 7 and note 7 are two entities. Nothing
// the coordinator holds for one may be read, replaced or dropped for the other.
import { afterEach, describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from '../engine.js';
import { evictProject } from '../revoke.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import { bootCoordinator, createSyncBackSinks } from './bindings.js';
import type { NewIntent, ServerResult } from './machine.js';

interface Row {
  project_id?: number;
  title: string;
}
type Table = 'notes' | 'tasks';

const SEVEN = asEntityId('7');
const table = (name: string): string => `CREATE TABLE ${name} (
  id text PRIMARY KEY,
  project_id integer,
  revision integer NOT NULL,
  title text
);
`;
const SCHEMA = {
  entities: { notes: 'id', tasks: 'id' },
  sql: `${table('tasks')}\n${table('notes')}`,
  version: 1,
};

let engine: PgliteEngine | undefined;
afterEach(async () => {
  await engine?.close();
  engine = undefined;
});

const write = (
  id: string,
  entityTable: Table,
  title: string,
  more: Partial<NewIntent<Row, Table>> = {}
): NewIntent<Row, Table> => ({
  auditLabel: 'row.title.update',
  change: { title },
  entityId: SEVEN,
  entityTable,
  expectedRevision: 1,
  id: asIntentId(id),
  ts: 1,
  ...more,
});

/** Task 7 of project 1 and note 7 of project 2; `answers` are the server's, by intent id. */
async function setup(answers: Record<string, ServerResult<Row>> = {}) {
  engine = await openEngine({ dataDir: 'memory://' });
  const sent: string[] = [];
  const c = await bootCoordinator<Row, Table>({
    base: {
      notes: { '7': { revision: 1, value: { title: 'note 7' } } },
      tasks: { '7': { revision: 1, value: { title: 'task 7' } } },
    },
    engine,
    schema: SCHEMA,
    submit: {
      submit: async (it) => {
        sent.push(it.id);
        return answers[it.id] ?? { retryAfterMs: 1, type: 'retry' };
      },
    },
    scheduleRetry: () => {},
    userId: 'user-1',
    workspaceId: asWorkspaceId('workspace-1'),
  });
  await engine.exec(`INSERT INTO tasks VALUES ('7', 1, 1, 'task 7');
    INSERT INTO notes VALUES ('7', 2, 1, 'note 7');`);
  const sink = createSyncBackSinks<Row>(
    createBaseTableSink(engine, [
      { columns: ['project_id', 'title'], table: 'tasks' },
      { columns: ['project_id', 'title'], table: 'notes' },
    ]),
    [
      { coordinator: c, overlayTable: 'tasks' },
      { coordinator: c, overlayTable: 'notes' },
    ]
  );
  const titles = () => ({
    note: c.project('notes', SEVEN)?.value.title,
    task: c.project('tasks', SEVEN)?.value.title,
  });
  const statuses = () => c.snapshot().intents.map((it) => `${it.id}:${it.status}`);
  return { c, engine, sent, sink, statuses, titles };
}
const ack = (serverRevision: number): ServerResult<Row> => ({
  rebaseSiblings: true,
  serverRevision,
  type: 'ack',
});

describe('two tables with an entity of the same id', () => {
  it('a write to one does not replace the unsent write to the other', async () => {
    const { c, statuses, titles } = await setup();
    await c.emit(write('i1', 'tasks', 'my task'));
    await c.emit(write('i2', 'notes', 'my note'));

    expect(statuses()).toEqual(['i1:queued', 'i2:queued']);
    expect(titles()).toEqual({ note: 'my note', task: 'my task' });
  });

  it('a write to one neither holds nor rebases a write to the other', async () => {
    const { c, sent, statuses } = await setup({ i1: ack(9) });
    await c.emit(write('i1', 'tasks', 'my task'));
    await c.emit(write('i2', 'notes', 'my note'));
    await c.flush();

    expect(sent).toEqual(['i1', 'i2']);
    expect(statuses()).toEqual(['i1:confirmed', 'i2:queued']);
    expect(c.snapshot().intents[1]?.expectedRevision).toBe(1);
  });

  it('a refused create of one leaves the writes to the other', async () => {
    const { c, statuses } = await setup({ i1: { type: 'reject' } });
    const NINE = asEntityId('9');
    await c.emit(write('i1', 'tasks', 'new', { entityId: NINE, expectedRevision: 0 }));
    await c.emit(write('i2', 'notes', 'edited', { entityId: NINE }));
    await c.flush();
    expect(statuses()).toEqual(['i1:rejected', 'i2:queued']);
  });

  it('a row or a delete of one leaves the row and the confirmed write of the other', async () => {
    const { c, sink, statuses, titles } = await setup({ i1: ack(2) });
    await c.emit(write('i1', 'tasks', 'my task'));
    await c.flush();
    await sink.applyChanges('notes', [
      { op: 'upsert', row: { id: '7', project_id: 2, revision: 5, title: 'their note' } },
    ]);
    expect(statuses()).toEqual(['i1:confirmed']);
    expect(titles()).toEqual({ note: 'their note', task: 'my task' });

    await sink.applyChanges('notes', [{ key: { id: '7' }, op: 'delete' }]);
    expect(statuses()).toEqual(['i1:confirmed']);
    expect(titles()).toEqual({ note: undefined, task: 'my task' });
  });

  it('revoking the project of one drops nothing of the other', async () => {
    const { c, engine, statuses, titles } = await setup();
    await c.emit(write('i1', 'tasks', 'my task'));
    await evictProject({
      coordinator: c,
      engine,
      projectId: asProjectId('1'),
      scopedTables: {
        notes: { column: 'project_id', idColumn: 'id', kind: 'direct' },
        tasks: { column: 'project_id', idColumn: 'id', kind: 'direct' },
      },
    });
    expect(statuses()).toEqual([]);
    expect(titles()).toEqual({ note: 'note 7', task: undefined });
  });
});

it('one UUID in two spellings is one entity', async () => {
  const { c } = await setup();
  const lower = asEntityId('aaaaaaaa-1111-4111-8111-111111111111');
  const upper = asEntityId(lower.toUpperCase());
  await c.applySync('tasks', lower, { title: 'server' }, 1);
  await c.emit(write('i1', 'tasks', 'mine', { entityId: upper }));
  expect(c.project('tasks', lower)?.value.title).toBe('mine');
});
