// A write that deletes its row, from `emit` to the feed, over the HTTP port, the `statebloom_intents` table and the SQL
// overlay. The log (`project`) and the query have to agree on whether the row is there at every step.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import type { IntentOp } from '@statebloom/boundaries';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { optimisticEntity } from '../projection/entity-overlay.js';
import { revokeProject, revokeWorkspace } from '../revoke.js';
import { createBaseTableSink } from '../sync/base-table-sink.js';
import type { RowChange } from '../sync/sync-source.js';
import {
  bootCoordinator,
  createHttpIntentSubmitPort,
  createSyncBackSink,
  type MutationResponse,
} from './bindings.js';
import { describeConflict } from './conflict.js';
import type { WritePathCoordinator } from './coordinator.js';

interface Note {
  project_id: string;
  title: string;
  workspace_id: string;
}
type Answer = MutationResponse | Promise<MutationResponse>;

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const PROJECT = 'project-1';
const NOTE = asEntityId('note-1');
const SCHEMA = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id text PRIMARY KEY,
  workspace_id uuid NOT NULL,
  project_id text NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);`,
};
const GONE: MutationResponse = { body: null, status: 204 };
const at = (revision: number, status = 200): MutationResponse => ({ body: { revision }, status });
const conflictAt = (revision: number, title: string): MutationResponse => ({
  body: { current: { project_id: PROJECT, revision, title, workspace_id: WS } },
  status: 409,
});
const synced = (revision: number, title = 'synced'): RowChange => ({
  op: 'upsert',
  row: { id: NOTE, project_id: PROJECT, revision, title, workspace_id: WS },
});
const REMOVED: RowChange = { key: { id: NOTE }, op: 'delete' };

let engine: PgliteEngine;
beforeEach(async () => {
  engine = await openEngine();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await engine.close();
});

/** A store whose server gives `answers` in turn; a request past them gets no answer. */
async function open(...answers: Answer[]) {
  const sent: Array<Record<string, unknown>> = [];
  const timers: Array<() => void> = [];
  const coordinator = await bootCoordinator<Note, 'notes'>({
    engine,
    schema: SCHEMA,
    scheduleRetry: (run) => timers.push(run),
    submit: createHttpIntentSubmitPort<Note>({
      mutation: {
        createPath: () => '/notes',
        updatePath: (_ws, id) => `/notes/${id}`,
        readAck(body) {
          const revision = (body as { revision?: number } | null)?.revision;
          return revision === undefined
            ? undefined
            : { rebaseSiblings: true, serverRevision: revision };
        },
        readRevision: () => undefined,
        readConflict(body) {
          const { current } = body as { current?: { revision: number } };
          return current && { serverRevision: current.revision, serverValue: current };
        },
      },
      send: ({ body, method, path }) => {
        sent.push({ body, method, path });
        return Promise.resolve(answers.shift() ?? new Promise<never>(() => {}));
      },
      workspaceId: WS,
    }),
    workspaceId: WS,
  });
  const sink = createSyncBackSink(
    createBaseTableSink(engine, [
      { columns: ['workspace_id', 'project_id', 'title'], table: 'notes' },
    ]),
    coordinator,
    { baseTable: 'notes' }
  );
  const qb = createQueryBuilder<object>();
  const overlay = {
    baseTable: 'notes',
    passthroughTypes: {},
    scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' as const }],
  };
  const query = qb
    .selectFrom(optimisticEntity(qb, overlay, ['title']).as('t'))
    .select(['title'])
    .compile();
  const write = (id: string, op: IntentOp, change: Partial<Note>, expectedRevision: number) =>
    coordinator.emit({
      auditLabel: 'note.write',
      change,
      entityId: NOTE,
      entityTable: 'notes',
      expectedRevision,
      id: asIntentId(id),
      op,
      createdAt: 1,
    });
  return {
    coordinator,
    create: (id: string, title: string) =>
      write(id, 'create', { project_id: PROJECT, title, workspace_id: WS }, 0),
    edit: (id: string, title: string, expectedRevision = 1) =>
      write(id, 'update', { title }, expectedRevision),
    feed: (...changes: RowChange[]) => sink.applyChanges('notes', changes),
    remove: (id: string, expectedRevision = 1) => write(id, 'delete', {}, expectedRevision),
    /** Runs the retry the coordinator scheduled. */
    retry: () => timers.shift()?.(),
    sent,
    /** The title of the note, by the query; undefined when it shows no row. */
    async shown(): Promise<string | undefined> {
      const { rows } = await engine.query<{ title: string }>(query.sql, query.parameters);
      expect(coordinator.project('notes', NOTE)?.value.title).toBe(rows[0]?.title);
      return rows[0]?.title;
    },
    stored: async () =>
      (
        await engine.query(
          'SELECT id, op, status, expected_revision AS expects FROM statebloom_intents ORDER BY created_at'
        )
      ).rows,
    write,
  };
}

describe('a delete the server accepts', () => {
  it('hides the row at once and until the feed has removed it, then leaves nothing', async () => {
    const t = await open(GONE);
    await t.feed(synced(1));
    expect(await t.shown()).toBe('synced');

    await t.remove('d');
    expect(await t.shown()).toBeUndefined();
    await t.coordinator.flush();
    expect(t.sent).toEqual([
      { body: { expected_revision: 1, intent_id: 'd' }, method: 'DELETE', path: `/notes/${NOTE}` },
    ]);
    expect(await t.shown()).toBeUndefined();
    await t.feed(synced(1)); // delivered again, from before the delete
    expect(await t.shown()).toBeUndefined();

    await t.feed(REMOVED);
    expect(await t.shown()).toBeUndefined();
    expect(await t.stored()).toEqual([]);
    expect(t.coordinator.snapshot().intents).toEqual([]);
  });

  it('stays hidden when the answer has the revision of the deleted row', async () => {
    const t = await open(at(3));
    await t.feed(synced(3));
    await t.remove('d', 3);
    await t.coordinator.flush();
    expect(await t.shown()).toBeUndefined();
    expect(await t.stored()).toMatchObject([{ id: 'd', status: 'confirmed' }]);
  });

  it('gives way to the row a server keeps and marks as deleted', async () => {
    const t = await open(at(2));
    await t.feed(synced(1));
    await t.remove('d');
    await t.coordinator.flush();
    await t.feed(synced(2, 'a tombstone'));
    expect(await t.shown()).toBe('a tombstone'); // the application filters it by `deleted_at`
    expect(await t.stored()).toEqual([]);
  });

  it('is collected when the feed removed the row before the answer', async () => {
    const answer = Promise.withResolvers<MutationResponse>();
    const t = await open(answer.promise);
    await t.feed(synced(1));
    await t.remove('d');
    const flushing = t.coordinator.flush();
    await expect.poll(() => t.sent.length).toBe(1);
    await t.feed(REMOVED);
    answer.resolve(GONE);
    await flushing;
    expect(await t.stored()).toEqual([]);
  });

  it('is collected by a snapshot without the row', async () => {
    const t = await open(GONE);
    await t.feed(synced(1));
    await t.remove('d');
    await t.coordinator.flush();
    await t.feed({ op: 'reset' }, { op: 'snapshot-end' });
    expect(await t.stored()).toEqual([]);
    expect(await t.shown()).toBeUndefined();
  });
});

// A server should keep the revisions of an id rising. Here the new row starts at 1 again, so its revision
// does not say that it is newer than the user's confirmed write.
describe('a row that is deleted and made again', () => {
  const MADE_AGAIN = synced(1, 'made again');
  const deliveries: ReadonlyArray<readonly [string, ReadonlyArray<ReadonlyArray<RowChange>>]> = [
    ['one batch', [[REMOVED, MADE_AGAIN]]],
    ['two batches', [[REMOVED], [MADE_AGAIN]]],
  ];

  it.each(deliveries)(
    'in %s shows, and an edit of it conflicts with one the page has not seen',
    async (_name, batches) => {
      const t = await open(at(2), conflictAt(2, 'theirs'));
      await t.feed(synced(1));
      await t.edit('mine', 'mine');
      await t.coordinator.flush();
      expect(await t.shown()).toBe('mine');

      for (const batch of batches) await t.feed(...batch);
      expect(await t.shown()).toBe('made again');
      expect(await t.stored()).toEqual([]);

      await t.edit('next', 'next');
      await t.coordinator.flush();
      expect(t.sent.at(-1)).toMatchObject({ body: { expected_revision: 1, intent_id: 'next' } });
      expect(t.coordinator.listConflicts()).toMatchObject([{ intentId: 'next' }]);
      expect(await t.shown()).toBe('made again');
    }
  );

  it.each(deliveries)('in %s shows after the own delete', async (_name, batches) => {
    const t = await open(GONE);
    await t.feed(synced(1));
    await t.remove('d');
    await t.coordinator.flush();

    for (const batch of batches) await t.feed(...batch);
    expect(await t.shown()).toBe('made again');
    expect(await t.stored()).toEqual([]);
    expect(t.coordinator.snapshot().intents).toEqual([]);
  });

  it.each(deliveries)(
    'in %s takes the confirmed edit also while a later one is unanswered',
    async (_name, batches) => {
      const t = await open(at(2));
      await t.feed(synced(1));
      await t.edit('mine', 'mine');
      await t.coordinator.flush();
      await t.edit('unsent', 'unsent');

      for (const batch of batches) await t.feed(...batch);
      expect(await t.stored()).toMatchObject([{ id: 'unsent', status: 'queued' }]);
      expect(await t.shown()).toBe('unsent');

      await t.edit('next', 'next');
      expect(await t.stored()).toMatchObject([
        { id: 'unsent', status: 'superseded' },
        { expects: 1, id: 'next', status: 'queued' },
      ]);
    }
  );
});

describe('a delete the server does not accept', () => {
  it('brings the row back when refused, says that it was a delete, and the row takes writes', async () => {
    const t = await open({ body: {}, status: 403 }, at(2));
    await t.feed(synced(1));
    await t.remove('d');
    await t.coordinator.flush();
    expect(await t.shown()).toBe('synced');
    expect(t.coordinator.listRejects()).toMatchObject([
      { change: {}, intentId: 'd', op: 'delete', reason: 'refused' },
    ]);

    await t.edit('e', 'edited');
    await t.coordinator.flush();
    expect(await t.shown()).toBe('edited');
  });

  it('brings the row back on a conflict, and can be made again at the revision of the server', async () => {
    const t = await open(conflictAt(2, 'theirs'), GONE);
    await t.feed(synced(1));
    await t.remove('d');
    await t.coordinator.flush();
    expect(await t.shown()).toBe('synced');
    await t.feed(synced(2, 'theirs'));
    expect(await t.shown()).toBe('theirs');

    const [conflict] = t.coordinator.listConflicts().map(describeConflict);
    expect(conflict).toMatchObject({ fields: [], op: 'delete', serverRevision: 2 });
    await t.write('again', conflict!.op, conflict!.change, conflict!.serverRevision);
    await t.coordinator.clearConflict(asIntentId('d'));
    expect(await t.shown()).toBeUndefined();
    await t.coordinator.flush();
    expect(t.sent.at(-1)).toMatchObject({ body: { expected_revision: 2 }, method: 'DELETE' });
    expect(t.coordinator.syncState()).toMatchObject({ conflicts: [], pending: 0, rejects: [] });
  });

  it('keeps the row hidden and is sent again by its id when the answer leaves it open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // The second may be the page of a proxy, so only a 204 needs no revision.
    const t = await open({ body: {}, status: 500 }, { body: '<html></html>', status: 200 }, GONE);
    await t.feed(synced(1));
    await t.remove('d');
    await t.coordinator.flush();
    for (const attempt of [1, 2]) {
      expect(await t.shown()).toBeUndefined();
      expect(t.coordinator.listRetrying()).toMatchObject([{ attempt, op: 'delete' }]);
      t.retry();
      await expect.poll(() => t.sent.length).toBe(attempt + 1);
      await t.coordinator.collectGarbage();
    }
    await expect.poll(() => t.coordinator.syncState().pending).toBe(0);
    expect(t.sent.map((it) => it['body'])).toEqual(
      Array.from({ length: 3 }, () => ({ expected_revision: 1, intent_id: 'd' }))
    );
    expect(await t.shown()).toBeUndefined();
  });
});

describe('a delete after other writes to its row', () => {
  it('is sent after an unsent edit at the revision that produced, and refused it leaves the edit', async () => {
    const t = await open(at(2), { body: {}, status: 403 });
    await t.feed(synced(1));
    await t.edit('e', 'edited');
    await t.remove('d');
    expect(await t.shown()).toBeUndefined();
    await t.coordinator.flush();
    expect(t.sent.map(({ body, method }) => [method, body])).toEqual([
      ['PATCH', { expected_revision: 1, intent_id: 'e', title: 'edited' }],
      ['DELETE', { expected_revision: 2, intent_id: 'd' }],
    ]);
    expect(await t.stored()).toEqual([
      { expects: 1, id: 'e', op: 'update', status: 'confirmed' },
      { expects: 2, id: 'd', op: 'delete', status: 'rejected' },
    ]);
    expect(await t.shown()).toBe('edited');
  });

  it('waits for the answer to the create of its row', async () => {
    const t = await open(at(5, 201), GONE);
    await t.create('c', 'made here');
    await t.remove('d');
    expect(await t.shown()).toBeUndefined();
    await t.coordinator.flush();
    expect(t.sent.map(({ method }) => method)).toEqual(['POST', 'DELETE']);
    expect(await t.stored()).toEqual([
      { expects: 0, id: 'c', op: 'create', status: 'confirmed' },
      { expects: 5, id: 'd', op: 'delete', status: 'confirmed' },
    ]);
    await t.feed(synced(5)); // the feed is behind
    expect(await t.shown()).toBeUndefined();
    await t.feed(REMOVED);
    expect(await t.stored()).toEqual([]);
  });

  it('goes with the create of its row when the server refuses that', async () => {
    const t = await open({ body: {}, status: 422 });
    await t.create('c', 'made here');
    await t.remove('d');
    await t.coordinator.flush();
    expect(t.sent).toHaveLength(1);
    expect(t.coordinator.listRejects().map(({ intentId, op }) => [intentId, op])).toEqual([
      ['c', 'create'],
      ['d', 'delete'],
    ]);
    expect(await t.shown()).toBeUndefined();
  });
});

describe('a write the store refuses because of a delete', () => {
  it('is any write to the row while the delete hides it', async () => {
    const t = await open();
    await t.feed(synced(1));
    await t.remove('d');
    const before = await t.stored();
    await expect(t.edit('e', 'edited')).rejects.toThrow('a row that is being deleted');
    await expect(t.remove('d2')).rejects.toThrow('a row that is being deleted');
    await expect(t.create('c', 'again')).rejects.toThrow('a row that is being deleted');
    await t.remove('d'); // the same write again is no new one
    expect(await t.stored()).toEqual(before);
    expect(t.coordinator.snapshot().intents).toHaveLength(1);
  });

  it('is a delete of no row, and one with a change', async () => {
    const t = await open();
    await expect(t.remove('d', 0)).rejects.toThrow('a create expects 0');
    await expect(t.write('d', 'delete', { title: 'x' }, 1)).rejects.toThrow('give it {}');
    expect(await t.stored()).toEqual([]);
  });
});

describe('access withdrawn while a delete is on the wire', () => {
  it.each<[string, (coordinator: WritePathCoordinator<Note, 'notes'>) => Promise<void>]>([
    [
      'the workspace',
      (coordinator) =>
        revokeWorkspace({
          coordinator,
          engine,
          schema: SCHEMA,
          scopedTables: { notes: 'workspace_id' },
          workspaceId: WS,
        }),
    ],
    [
      'the project',
      (coordinator) =>
        revokeProject({
          coordinator,
          engine,
          projectId: asProjectId(PROJECT),
          scopedTables: { notes: { column: 'project_id', idColumn: 'id', kind: 'direct' } },
        }),
    ],
  ])('removes the row and the delete with %s, whatever the server answers', async (_, revoke) => {
    const answer = Promise.withResolvers<MutationResponse>();
    const t = await open(answer.promise);
    await t.feed(synced(1));
    await t.remove('d');
    const flushing = t.coordinator.flush();
    await expect.poll(() => t.sent.length).toBe(1);
    await revoke(t.coordinator);
    answer.resolve(conflictAt(2, 'secret'));
    await flushing;

    expect(await t.shown()).toBeUndefined();
    expect(await t.stored()).toEqual([]);
    expect((await engine.query('SELECT id FROM notes')).rows).toEqual([]);
    expect(t.coordinator.syncState()).toEqual({
      conflicts: [],
      pending: 0,
      rejects: [],
      retrying: [],
    });
  });
});
