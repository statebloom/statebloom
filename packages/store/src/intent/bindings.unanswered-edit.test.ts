// A confirmed create whose row the feed says is gone, while an edit of the row has no answer. Without the
// create nothing says which project the edit is of, and a revocation of any project would take it.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import type { IntentOp } from '@statebloom/boundaries';
import { openEngine, type PgliteEngine } from '../engine.js';
import { revokeProject } from '../revoke.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import type { RowChange } from '../sync/sync-source.js';
import { bootCoordinator, createSyncBackSinks } from './bindings.js';
import type { ServerResult } from './machine.js';

type Row = Record<string, unknown>;
type Table = 'comments' | 'tasks';

const SCHEMA = {
  entities: { comments: { id: 'id', parent: { column: 'task_id', table: 'tasks' } }, tasks: 'id' },
  sql: `CREATE TABLE tasks (id text PRIMARY KEY, project_id text, revision integer NOT NULL);
CREATE TABLE comments (id text PRIMARY KEY, task_id text, body text, revision integer NOT NULL);
`,
} as const;
const PIVOT = { idColumn: 'id', projectColumn: 'project_id', table: 'tasks' };
const ACK: ServerResult<Row> = { kind: 'ack', rebaseSiblings: true, serverRevision: 1 };
const COMMENT = asEntityId('new');
/** JSON holds it, and `jsonb` refuses it. */
const UNSTORABLE = '\u0000';

/** Two ways the feed says that the comment is gone. The snapshot was taken before the server had it. */
const GONE: ReadonlyArray<readonly [string, ReadonlyArray<RowChange>]> = [
  ['a snapshot taken before the create', [{ op: 'reset' }, { op: 'snapshot-end' }]],
  ['a delete', [{ key: { id: COMMENT }, op: 'delete' }]],
];

let engine: PgliteEngine;
beforeEach(async () => {
  engine = await openEngine();
});
afterEach(() => engine.close());

/** A store with a comment the server has confirmed, on a synced task of the project `kept`. */
async function open() {
  const answers = new Map<string, Error | ServerResult<Row>>();
  let onTransaction: (() => void) | undefined;
  const coordinator = await bootCoordinator<Row, Table>({
    engine,
    retryAttemptCap: 1,
    scheduleRetry: () => {},
    schema: SCHEMA,
    submit: {
      submit: async ({ id }) => {
        const answer = answers.get(id) ?? ACK;
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
    workspaceId: asWorkspaceId('workspace-1'),
  });
  const base = createBaseTableSink(
    {
      transaction(fn) {
        onTransaction?.();
        onTransaction = undefined;
        return engine.transaction(fn);
      },
    },
    [
      { columns: ['project_id'], table: 'tasks' },
      { columns: ['task_id', 'body'], table: 'comments' },
    ]
  );
  const sink = createSyncBackSinks(base, [
    { baseTable: 'tasks', coordinator },
    { baseTable: 'comments', coordinator },
  ]);
  const emit = (id: string, op: IntentOp, change: Row, entityTable: Table = 'comments') =>
    coordinator.emit({
      auditLabel: `row.${op}`,
      change,
      createdAt: 1,
      entityId: entityTable === 'comments' ? COMMENT : asEntityId('task'),
      entityTable,
      expectedRevision: op === 'create' ? 0 : 1,
      id: asIntentId(id),
      op,
    });
  await sink.applyChanges('tasks', [
    { op: 'upsert', row: { id: 'task', project_id: 'kept', revision: 1 } },
  ]);
  await emit('create', 'create', { body: 'first', task_id: 'task' });
  await coordinator.flush();
  return {
    answers,
    coordinator,
    emit,
    feed: (changes: ReadonlyArray<RowChange>) => sink.applyChanges('comments', changes),
    /** The ids of the writes in memory and in the store, which are the same. */
    async held() {
      const { rows } = await engine.query<{ id: string }>('SELECT id FROM statebloom_intents');
      const stored = rows.map(({ id }) => id).sort();
      expect(
        coordinator
          .snapshot()
          .intents.map(({ id }) => id)
          .sort()
      ).toEqual(stored);
      return stored;
    },
    revoke: (projectId = 'other') =>
      revokeProject({
        coordinator,
        engine,
        projectId: asProjectId(projectId),
        scopedTables: {
          comments: { column: 'task_id', idColumn: 'id', kind: 'via-pivot', pivot: PIVOT },
          tasks: { column: 'project_id', idColumn: 'id', kind: 'direct' },
        },
      }),
    shown: () => coordinator.project('comments', COMMENT)?.value['body'],
    whileStoring(act: () => void) {
      onTransaction = act;
    },
  };
}

describe('a row made again after the feed deleted it', () => {
  const row = (body: string): RowChange => ({
    op: 'upsert',
    row: { body, id: COMMENT, revision: 1, task_id: 'task' },
  });

  it.each<readonly [string, boolean, ReadonlyArray<string>]>([
    ['replaces an unsent edit', false, []],
    ['waits behind an edit that is then refused', true, ['edit']],
  ])(
    'keeps showing once the server has it, until its row arrives: one that %s',
    async (_name, isSent, left) => {
      const store = await open();
      await store.feed([row('first')]);
      await store.emit('edit', 'update', { body: 'edited' });
      if (isSent) {
        store.answers.set('edit', new Error('no answer'));
        await store.coordinator.flush();
      }
      await store.feed([{ key: { id: COMMENT }, op: 'delete' }]);
      await store.emit('again', 'create', { body: 'made again', task_id: 'task' });

      store.answers.set('edit', { kind: 'reject' });
      await store.coordinator.flush();
      expect(store.shown()).toBe('made again');
      expect(await store.held()).toEqual(['again', ...left]);

      await store.feed([row('made again')]);
      expect(store.shown()).toBe('made again');
      expect(await store.held()).toEqual(left);
    }
  );
});

describe.each(GONE)('a confirmed create that %s leaves out', (_name, gone) => {
  it.each<readonly [IntentOp, Row]>([
    ['update', { body: 'edited' }],
    ['delete', {}],
  ])('stays behind an unsent %s, which outlives a revocation', async (op, change) => {
    const store = await open();
    await store.emit('later', op, change);

    await store.feed(gone);
    await store.revoke();

    expect(await store.held()).toEqual(['create', 'later']);
    expect(store.shown()).toBe(change['body']);
  });

  it.each<readonly [string, ServerResult<Row>, ReadonlyArray<string>]>([
    ['accepted', { ...ACK, serverRevision: 2 }, []],
    ['refused', { kind: 'reject' }, ['edit']],
  ])('is collected once the edit is %s', async (_answer, answer, left) => {
    const store = await open();
    await store.emit('edit', 'update', { body: 'edited' });
    await store.feed(gone);
    store.answers.set('edit', answer);

    await store.coordinator.flush();

    expect(await store.held()).toEqual(left);
    expect(store.shown()).toBeUndefined();
  });

  it('is collected with the edit the user discards', async () => {
    const store = await open();
    await store.emit('edit', 'update', { body: 'edited' });
    await store.feed(gone);
    store.answers.set('edit', new Error('no answer'));
    await store.emit('other', 'update', {}, 'tasks'); // answered, so the edit reaches its cap
    await store.coordinator.flush();
    expect(store.coordinator.listRejects().map((it) => it.reason)).toEqual(['unanswered']);
    expect(store.shown()).toBe('edited');

    await store.coordinator.discardUnanswered(asIntentId('edit'));

    expect(await store.held()).not.toContain('create');
    expect(store.shown()).toBeUndefined();
  });

  it('stays behind an edit made while the batch is stored', async () => {
    const store = await open();
    let edited: Promise<void> | undefined;
    store.whileStoring(() => {
      edited = store.emit('edit', 'update', { body: 'edited' });
    });

    await store.feed(gone);
    await edited;
    await store.revoke();

    expect(await store.held()).toEqual(['create', 'edit']);
    expect(store.shown()).toBe('edited');
    await store.coordinator.flush();
    expect(await store.held()).toEqual([]);
  });

  it('goes with an edit made while the batch is stored that cannot be stored itself', async () => {
    const store = await open();
    let edited: Promise<unknown> | undefined;
    store.whileStoring(() => {
      edited = store.emit('edit', 'update', { body: UNSTORABLE }).catch((error: unknown) => error);
    });

    await store.feed(gone);
    expect(await edited).toBeInstanceOf(Error);

    expect(store.shown()).toBeUndefined();
    expect(await store.held()).toEqual([]);
    // A later edit does not bring it back.
    await store.emit('later', 'update', { body: 'later' });
    expect(await store.held()).toEqual(['later']);
  });

  it('stays while another edit made during the batch is still to be stored', async () => {
    const store = await open();
    let edits: Promise<unknown> | undefined;
    store.whileStoring(() => {
      edits = Promise.allSettled([
        store.emit('refused', 'update', { body: UNSTORABLE }),
        store.emit('edit', 'update', { body: 'edited' }),
      ]);
    });

    await store.feed(gone);
    expect(await edits).toMatchObject([{ status: 'rejected' }, { status: 'fulfilled' }]);

    expect(await store.held()).toEqual(['create', 'edit']);
    expect(store.shown()).toBe('edited');
  });

  it.each<readonly [string, ReadonlyArray<string>]>([
    ['kept', []],
    ['other', ['create', 'edit']],
  ])(
    'is judged by a revocation of the project %s that comes before an edit made during the batch',
    async (project, left) => {
      const store = await open();
      let steps: Promise<unknown> | undefined;
      store.whileStoring(() => {
        const revoked = store.revoke(project);
        steps = Promise.all([revoked, store.emit('edit', 'update', { body: 'edited' })]);
      });

      await store.feed(gone);
      await steps;

      expect(await store.held()).toEqual(left);
      expect(store.shown()).toBe(left.length > 0 ? 'edited' : undefined);
    }
  );
});
