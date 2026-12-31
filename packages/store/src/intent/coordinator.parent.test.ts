// A row made offline often names another one made offline: a comment its task. The schema's `entities`
// say which column does, and the coordinator then waits with the comment until the server has the task.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import { ClientSchemaError } from '../client-schema-error.js';
import { openEngine } from '../engine.js';
import type { ClientSchema, EntityTables } from '../schema-loader.js';
import { bootCoordinator } from './bindings.js';
import { createWritePathCoordinator, type WritePathCoordinator } from './coordinator.js';
import { createLog, type NewIntent, type ServerResult } from './machine.js';
import type { IntentChange } from './store.js';

interface Row {
  parent_id?: number | string;
  task_id?: number | string;
  title: string;
}
type Answer = ServerResult<Row>;

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const CREATED: Answer = { kind: 'ack', serverRevision: 1, rebaseSiblings: true };
const SHED: Answer = { kind: 'retry', retryAfterMs: 2000 };
const REFUSED: Answer = { kind: 'reject' };

const ENTITIES: EntityTables = {
  comments: { id: 'id', parent: { column: 'task_id', table: 'tasks' } },
  reactions: { id: 'id', parent: { column: 'parent_id', table: 'comments' } },
  tasks: { id: 'id', parent: { column: 'parent_id', table: 'tasks' } },
};

let createdAt = 0;
/** The create of `table`'s row `entityId`; the write has the name of both, as `tasks 1`. */
function create(table: string, entityId: string, change: Partial<Row> = {}): NewIntent<Row> {
  createdAt += 1;
  return {
    auditLabel: 'row.create',
    change: { title: 'new', ...change },
    entityId: asEntityId(entityId),
    entityTable: table,
    op: 'create' as const,
    expectedRevision: 0,
    id: asIntentId(`${table} ${entityId}`),
    createdAt,
  };
}
const edit = (id: string, table: string, entityId: string, change: Partial<Row>) => ({
  ...create(table, entityId),
  auditLabel: 'row.edit',
  change,
  op: 'update' as const,
  expectedRevision: 1,
  id: asIntentId(id),
});

function setup(
  answer: (id: string, attempt: number) => Answer | Promise<Answer>,
  options: {
    entities?: EntityTables;
    intents?: ReadonlyArray<Intent<Partial<Row>>>;
    retryAttemptCap?: number;
    write?: (changes: ReadonlyArray<IntentChange<Row>>) => Promise<void>;
  } = {}
) {
  const attempts = new Map<string, number>();
  const sent: string[] = [];
  const stored: Array<ReadonlyArray<IntentChange<Row>>> = [];
  const c = createWritePathCoordinator<Row, string>({
    entities: options.entities ?? ENTITIES,
    initial: {
      ...createLog<Row>({ tasks: { old: { revision: 1, value: { title: 'old' } } } }),
      intents: options.intents ?? [],
    },
    persistence: { write: options.write ?? (async (changes) => void stored.push(changes)) },
    ...(options.retryAttemptCap !== undefined && { retryAttemptCap: options.retryAttemptCap }),
    submit: {
      async submit({ id }) {
        const attempt = (attempts.get(id) ?? 0) + 1;
        attempts.set(id, attempt);
        sent.push(id);
        return answer(id, attempt);
      },
    },
    workspaceId: WS,
  });
  return { c, sent, stored };
}

const statuses = (c: WritePathCoordinator<Row>) =>
  Object.fromEntries(c.snapshot().intents.map((it) => [it.id, it.status]));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// The row in the feed does not say that the server accepted the create: another client may have made it.
describe('a write whose parent has a row while its create has no answer', () => {
  /**
   * The answer to the create of task 1 was lost, and the feed has its row. One flush repeats the create.
   * Another one reaches the comment on the task while the feed's delete of the row is being stored.
   */
  async function claimDuringDelete(onDelete: (answerTask: (answer: Answer) => void) => void) {
    const repeated = Promise.withResolvers<Answer>();
    const other = Promise.withResolvers<Answer>();
    const stored: Array<IntentChange<Row>> = [];
    let isDeleting = false;
    const { c, sent } = setup(
      (id, attempt) => {
        if (id === 'other') return other.promise;
        if (id !== 'tasks 1') return id === 'settled' ? { ...CREATED, serverRevision: 2 } : CREATED;
        return attempt === 1 ? Promise.reject(new Error('lost')) : repeated.promise;
      },
      {
        async write(changes) {
          if (isDeleting && changes.some((it) => it.op === 'remove')) {
            isDeleting = false;
            onDelete(repeated.resolve);
            other.reject(new Error('lost'));
            await vi.advanceTimersByTimeAsync(0);
          }
          stored.push(...changes);
        },
      }
    );
    await c.emit(create('tasks', '1'));
    await c.flush();
    await c.applySync('tasks', asEntityId('1'), { title: 'new' }, 1);
    await c.applySync('tasks', asEntityId('2'), { title: 'two' }, 1);
    await c.emit(edit('settled', 'tasks', 'old', { title: 'mine' }));
    await c.emit(edit('other', 'tasks', '2', { title: 'mine' }));
    await c.emit(create('comments', '1', { task_id: '1' }));
    const flushes = [c.flush(), c.flush()];
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(['tasks 1', 'tasks 1', 'settled', 'other']);

    isDeleting = true;
    await c.applySyncBatch([
      { deleted: true, entityId: asEntityId('1'), entityTable: 'tasks' },
      { entityId: asEntityId('old'), entityTable: 'tasks', revision: 2, value: { title: 'mine' } },
    ]);
    await vi.advanceTimersByTimeAsync(0);
    /** The last status its row got. */
    const statusStored = (id: string) =>
      stored
        .flatMap((it) => {
          if (it.op === 'insert') return it.intent.id === id ? [it.intent.status] : [];
          if (it.op === 'remove' || it.set.status === undefined) return [];
          return it.ids.some((own) => own === id) ? [it.set.status] : [];
        })
        .at(-1);
    return { answerTask: repeated.resolve, c, flushes, sent, statusStored };
  }

  it('is not sent when it was refused with the parent', async () => {
    const { c, flushes, sent, statusStored } = await claimDuringDelete((answerTask) =>
      answerTask(REFUSED)
    );
    await Promise.all(flushes);
    expect(sent).not.toContain('comments 1');
    expect(c.listRejects().map((it) => it.intentId)).toEqual(['tasks 1', 'comments 1']);
    expect(statuses(c)).toMatchObject({ 'comments 1': 'rejected' });
    expect(statusStored('comments 1')).toBe('rejected');
  });

  it('waits for the answer to the create of the parent', async () => {
    const { answerTask, c, flushes, sent, statusStored } = await claimDuringDelete(() => {});
    expect(sent).not.toContain('comments 1');
    expect(statusStored('comments 1')).toBe('queued');

    answerTask(CREATED);
    await Promise.all(flushes);
    expect(sent.at(-1)).toBe('comments 1');
    expect(statuses(c)).toMatchObject({ 'comments 1': 'confirmed' });
    expect(statusStored('comments 1')).toBe('confirmed');
  });
});

describe('a write that names a parent the server does not have yet', () => {
  it('is sent once the parent is confirmed, while an unrelated write goes in the same flush', async () => {
    const { c, sent } = setup((id, attempt) =>
      id === 'tasks 1' && attempt === 1 ? SHED : CREATED
    );
    await c.emit(create('tasks', '1'));
    await c.emit(create('comments', '1', { task_id: '1' }));
    await c.emit(create('comments', '2', { task_id: 'old' }));
    await c.flush();
    expect(sent).toEqual(['tasks 1', 'comments 2']);
    expect(statuses(c)).toMatchObject({ 'comments 1': 'queued', 'tasks 1': 'queued' });

    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toEqual(['tasks 1', 'comments 2', 'tasks 1', 'comments 1']);
    expect(statuses(c)).toMatchObject({ 'comments 1': 'confirmed', 'tasks 1': 'confirmed' });
    expect(c.hasReject()).toBe(false);
  });

  it('waits whichever was made first, in any spelling of the id, and as a number', async () => {
    const LOWER = '33333333-3333-1333-8333-aaaaaaaaaaaa';
    const { c, sent } = setup(() => CREATED);
    await c.emit(create('comments', '1', { task_id: LOWER.toUpperCase() }));
    await c.emit(create('comments', '2', { task_id: 7 }));
    await c.emit(create('tasks', LOWER));
    await c.emit(create('tasks', '7'));
    await c.flush();
    expect(sent).toEqual([`tasks ${LOWER}`, 'tasks 7', 'comments 1', 'comments 2']);
  });

  it('waits when it is an edit that moves a row to the new parent', async () => {
    const { c, sent } = setup((id) => (id === 'tasks 1' ? SHED : CREATED));
    await c.emit(create('tasks', '1'));
    await c.emit(edit('move', 'comments', '5', { task_id: '1' }));
    await c.emit(edit('rename', 'comments', '6', { title: 'x' }));
    await c.flush();
    expect(sent).toEqual(['tasks 1', 'rename']);
  });

  it('is sent at once when it names itself, or a row of another table with the same id', async () => {
    const { c, sent } = setup((id) => (id === 'tasks 1' ? CREATED : SHED));
    await c.emit(create('reactions', '9'));
    await c.emit(create('comments', '1', { task_id: '9' }));
    await c.emit(create('tasks', '1', { parent_id: '1' }));
    await c.flush();
    expect(sent).toEqual(['reactions 9', 'comments 1', 'tasks 1']);
  });

  it('is refused when that parent waits for it, directly or through others, and leaves the rest to be sent', async () => {
    const { c, sent } = setup(() => CREATED);
    await c.emit(create('tasks', '1', { parent_id: '2' }));
    await expect(c.emit(create('tasks', '2', { parent_id: '1' }))).rejects.toThrow(
      /neither could be sent/
    );
    expect(Object.keys(statuses(c))).toEqual(['tasks 1']);

    await c.emit(create('tasks', '2', { parent_id: '3' }));
    await expect(c.emit(create('tasks', '3', { parent_id: '1' }))).rejects.toThrow(
      /neither could be sent/
    );
    await c.emit(create('tasks', '3', { parent_id: '3' }));
    await c.emit(create('tasks', '4', { parent_id: '3' }));
    await c.flush();
    expect(sent).toEqual(['tasks 3', 'tasks 4', 'tasks 2', 'tasks 1']);
  });

  it('may name a row that names it in turn once the server has that row', async () => {
    const { c, sent } = setup(() => CREATED);
    await c.emit(create('tasks', '1', { parent_id: '2' }));
    await c.flush();
    await c.emit(create('tasks', '2', { parent_id: '1' }));
    await c.flush();
    expect(sent).toEqual(['tasks 1', 'tasks 2']);
  });

  it('is sent as before when the schema names no parent', async () => {
    const { c, sent } = setup((id) => (id === 'tasks 1' ? REFUSED : CREATED), {
      entities: { comments: 'id', tasks: { id: 'id' } },
    });
    await c.emit(create('tasks', '1'));
    await c.emit(create('comments', '1', { task_id: '1' }));
    await c.flush();
    expect(sent).toEqual(['tasks 1', 'comments 1']);
    expect(statuses(c)).toEqual({ 'comments 1': 'confirmed', 'tasks 1': 'rejected' });
  });
});

describe('a parent the server refuses', () => {
  it.each<[string, Answer]>([
    ['a refusal', REFUSED],
    ['a conflict', { kind: 'conflict', serverRevision: 4, serverValue: { title: 'theirs' } }],
  ])('takes what was made under it down with it, in one write: %s', async (_kind, answer) => {
    const { c, sent, stored } = setup((id) => (id === 'tasks 1' ? answer : CREATED));
    await c.emit(create('tasks', '1'));
    await c.emit(create('comments', '1', { task_id: '1' }));
    await c.emit(edit('comment edit', 'comments', '1', { title: 'edited' }));
    await c.emit(create('reactions', '1', { parent_id: '1' }));
    await c.emit(create('tasks', '2', { parent_id: '1' }));
    await c.emit(create('comments', '2', { task_id: 'old' }));
    stored.length = 0;
    await c.flush();

    expect(sent).toEqual(['tasks 1', 'comments 2']);
    const under = ['comments 1', 'comment edit', 'reactions 1', 'tasks 2'];
    expect(
      c
        .listRejects()
        .filter((it) => it.intentId !== 'tasks 1')
        .map((it) => [it.intentId, it.reason])
    ).toEqual(under.map((id) => [id, 'refused']));
    expect(statuses(c)).toMatchObject({ 'comments 2': 'confirmed', 'tasks 1': 'rejected' });
    expect(c.project('comments', asEntityId('1'))).toBeUndefined();

    const refusals = stored.filter((changes) =>
      changes.some((it) => it.op === 'update' && it.set.status === 'rejected')
    );
    expect(refusals).toHaveLength(1);
    expect(refusals[0]?.flatMap((it) => (it.op === 'update' ? it.ids : []))).toEqual([
      'tasks 1',
      ...under,
    ]);
  });

  // Another client made a task with the same id, and the feed has its row at the revision the edits expect.
  it('takes them down too when the row of another client has its id, and sends none to that row', async () => {
    const { c, sent } = setup((id) => (id === 'tasks 1' ? REFUSED : CREATED));
    await c.emit(create('tasks', '1'));
    await c.emit(edit('task edit', 'tasks', '1', { title: 'mine' }));
    await c.applySync('tasks', asEntityId('1'), { title: 'theirs' }, 1);
    await c.emit(create('comments', '1', { task_id: '1' }));
    await c.emit({ ...edit('task delete', 'tasks', '1', {}), op: 'delete' });
    await c.flush();
    await c.flush();

    expect(sent).toEqual(['tasks 1']);
    expect(c.listRejects().map((it) => [it.intentId, it.reason])).toEqual([
      ['tasks 1', 'refused'],
      ['task edit', 'refused'],
      ['comments 1', 'refused'],
      ['task delete', 'refused'],
    ]);
    expect(c.project('tasks', asEntityId('1'))?.value).toEqual({ title: 'theirs' });
  });

  it('takes down an edit made on the create it replaced', async () => {
    const { c, sent } = setup(() => REFUSED);
    await c.emit(create('tasks', '1'));
    await c.emit(edit('task edit', 'tasks', '1', { parent_id: 'old' }));
    await c.emit({ ...create('tasks', '1'), id: asIntentId('again') });
    await c.applySync('tasks', asEntityId('1'), { title: 'theirs' }, 1);
    await c.flush();
    expect(sent).toEqual(['again']);
    expect(statuses(c)).toEqual({ again: 'rejected', 'task edit': 'rejected' });
  });

  it('frees what waited behind a write it takes down, in the same flush', async () => {
    const { c, sent } = setup((id) => (id === 'tasks 1' ? REFUSED : CREATED));
    await c.emit(edit('move', 'comments', '5', { task_id: '1' }));
    await c.emit(edit('rename', 'comments', '5', { title: 'x' }));
    await c.emit(create('tasks', '1'));
    await c.flush();
    expect(sent).toEqual(['tasks 1', 'rename']);
    expect(statuses(c)).toEqual({ move: 'rejected', rename: 'confirmed', 'tasks 1': 'rejected' });
  });

  it('refuses a child made while the refusal was being stored, which is never sent', async () => {
    const storing = Promise.withResolvers<void>();
    const stored = Promise.withResolvers<void>();
    const inserted: Array<[string, string]> = [];
    const { c, sent } = setup(() => REFUSED, {
      async write([change]) {
        if (change?.op === 'insert') inserted.push([change.intent.id, change.intent.status]);
        if (change?.op !== 'update' || change.set.status !== 'rejected') return;
        storing.resolve();
        await stored.promise;
      },
    });
    await c.emit(create('tasks', '1'));
    const flushing = c.flush();
    await storing.promise;
    const late = c.emit(create('comments', '1', { task_id: '1' }));
    stored.resolve();
    await Promise.all([flushing, late]);
    await c.flush();
    expect(sent).toEqual(['tasks 1']);
    expect(inserted.at(-1)).toEqual(['comments 1', 'rejected']);
    expect(statuses(c)).toEqual({ 'comments 1': 'rejected', 'tasks 1': 'rejected' });
  });

  it('lists once a child that was listed as unanswered', async () => {
    const { c } = setup((id) => {
      if (id === 'tasks 1') return REFUSED;
      return id === 'comments 1' ? SHED : CREATED;
    });
    await c.emit(create('comments', '1', { task_id: '1' }));
    for (const n of [2, 3, 4]) {
      await c.emit(create('comments', `${n}`));
      await c.flush();
      await vi.advanceTimersByTimeAsync(1999);
      if (n < 4) await c.emit(create('reactions', `${n}`));
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(c.listRejects().map((it) => it.reason)).toEqual(['unanswered']);
    await c.emit(create('tasks', '1'));
    await c.flush();
    expect(c.listRejects().map((it) => [it.intentId, it.reason])).toEqual([
      ['tasks 1', 'refused'],
      ['comments 1', 'refused'],
    ]);
  });
});

// The page may emit before it has heard of the refusal, or save a form that was open all along.
describe('a write that arrives after its create was refused', () => {
  const T1 = asEntityId('1');
  const listed = (c: WritePathCoordinator<Row>) =>
    c.listRejects().map((it) => [it.intentId, it.reason]);

  async function refused(answer = REFUSED) {
    const store = setup((id) => (id === 'tasks 1' ? answer : { ...CREATED, serverRevision: 2 }));
    await store.c.emit(create('tasks', '1'));
    await store.c.flush();
    store.stored.length = 0;
    return store;
  }

  it.each([
    ['no row has its id', false],
    ['the row of another client has its id', true],
  ])('is refused too while the refusal is listed: %s', async (_name, hasRow) => {
    const { c, sent, stored } = await refused();
    if (hasRow) await c.applySync('tasks', T1, { title: 'theirs' }, 1);
    stored.length = 0;
    await c.emit(edit('edit', 'tasks', '1', { title: 'mine' }));
    await c.emit({ ...edit('delete', 'tasks', '1', {}), op: 'delete' });
    await c.emit(create('comments', '1', { task_id: '1' }));
    await c.emit(create('reactions', '1', { parent_id: '1' }));
    await c.flush();

    expect(sent).toEqual(['tasks 1']);
    expect(listed(c)).toEqual(
      ['tasks 1', 'edit', 'delete', 'comments 1', 'reactions 1'].map((id) => [id, 'refused'])
    );
    expect(
      stored.flat().map((it) => (it.op === 'insert' ? [it.intent.id, it.intent.status] : it))
    ).toEqual(['edit', 'delete', 'comments 1', 'reactions 1'].map((id) => [id, 'rejected']));
  });

  it('replaces no unsent write', async () => {
    const { c, sent } = await refused();
    await c.applySync('tasks', T1, { title: 'theirs' }, 3);
    await c.emit({ ...edit('on their row', 'tasks', '1', { title: 'a' }), expectedRevision: 3 });
    await c.emit(edit('late', 'tasks', '1', { title: 'b' }));
    await c.flush();
    expect(sent).toEqual(['tasks 1', 'on their row']);
    expect(statuses(c)).toMatchObject({ late: 'rejected' });
  });

  it('is refused after the notice was dismissed until a row with the id arrives', async () => {
    const { c, sent } = await refused();
    await c.acknowledgeReject(asIntentId('tasks 1'));
    await c.emit(edit('late', 'tasks', '1', { title: 'mine' }));
    await c.applySync('tasks', T1, { title: 'theirs' }, 1);
    await c.emit(edit('on their row', 'tasks', '1', { title: 'mine' }));
    await c.emit(create('comments', '1', { task_id: '1' }));
    await c.flush();
    expect(sent).toEqual(['tasks 1', 'on their row', 'comments 1']);
    expect(listed(c)).toEqual([['late', 'refused']]);
  });

  it('is sent when the row was created again', async () => {
    const { c, sent } = await refused();
    await c.emit({ ...create('tasks', '1'), id: asIntentId('again') });
    await c.acknowledgeReject(asIntentId('tasks 1'));
    await c.emit(edit('edit', 'tasks', '1', { title: 'mine' }));
    await c.flush();
    expect(sent).toEqual(['tasks 1', 'again', 'edit']);
  });

  it('is sent when it is the overwrite the user chose for a conflict', async () => {
    const { c, sent } = await refused({
      kind: 'conflict',
      serverRevision: 1,
      serverValue: { title: 'theirs' },
    });
    await c.emit(edit('late', 'tasks', '1', { title: 'late' }));
    const [conflict] = c.listConflicts();
    await c.emit(edit('keep mine', 'tasks', '1', conflict?.change ?? {}));
    await c.clearConflict(asIntentId('tasks 1'));
    await c.flush();
    expect(sent).toEqual(['tasks 1', 'keep mine']);
    expect(listed(c)).toEqual([['late', 'refused']]);
  });
});

describe('an unanswered create the user drops', () => {
  const T1 = asEntityId('1');
  const TASK = asIntentId('tasks 1');

  /** Task 1 has no answer at the retry cap. */
  async function unanswered(write?: (changes: ReadonlyArray<IntentChange<Row>>) => Promise<void>) {
    const store = setup((id) => (id === 'tasks 1' ? SHED : CREATED), {
      retryAttemptCap: 1,
      ...(write !== undefined && { write }),
    });
    await store.c.emit(create('tasks', '1'));
    await store.c.emit(create('reactions', 'other'));
    await store.c.flush();
    expect(store.c.listRejects()).toMatchObject([{ intentId: TASK, reason: 'unanswered' }]);
    store.sent.length = 0;
    return store;
  }

  it('takes down what needs its row, in one write, and sends none of it to the row of another client', async () => {
    const { c, sent, stored } = await unanswered();
    await c.emit(edit('edit', 'tasks', '1', { title: 'mine' }));
    await c.emit(create('comments', '1', { task_id: '1' }));
    await c.emit(edit('comment edit', 'comments', '1', { title: 'edited' }));
    await c.applySync('tasks', T1, { title: 'theirs' }, 1);
    await c.emit(create('comments', '2', { task_id: 'old' }));
    stored.length = 0;
    await c.discardUnanswered(TASK);

    const under = ['edit', 'comments 1', 'comment edit'];
    expect(stored).toEqual([
      [
        { ids: under, op: 'update', set: { status: 'rejected' } },
        { ids: [TASK], op: 'remove' },
      ],
    ]);
    expect(c.listRejects().map((it) => [it.intentId, it.reason])).toEqual(
      under.map((id) => [id, 'refused'])
    );
    await c.flush();
    expect(sent).toEqual(['comments 2']);
    expect(c.project('tasks', T1)).toMatchObject({ optimistic: false, value: { title: 'theirs' } });
  });

  it('leaves an edit made on a later revision of the row, and the edits made once it is dropped', async () => {
    const { c, sent } = await unanswered();
    await c.applySync('tasks', T1, { title: 'new' }, 2);
    await c.emit({ ...edit('before', 'tasks', '1', { title: 'mine' }), expectedRevision: 2 });
    await c.discardUnanswered(TASK);
    await c.emit(edit('after', 'tasks', '1', { parent_id: 'old' }));
    await c.flush();
    expect(sent).toEqual(['before', 'after']);
    expect(c.listRejects()).toEqual([]);
  });

  it('leaves the edits to another create of the row', async () => {
    const { c, sent } = await unanswered();
    await c.emit({ ...create('tasks', '1'), id: asIntentId('again') });
    await c.emit(edit('edit', 'tasks', '1', { title: 'mine' }));
    await c.discardUnanswered(TASK);
    await c.flush();
    expect(sent).toEqual(['again', 'edit']);
  });

  it('takes down an edit that arrives while it is dropped, and one that arrives after', async () => {
    const storing = Promise.withResolvers<void>();
    const inserted: Array<[string, string]> = [];
    const { c, sent } = await unanswered(async (changes) => {
      for (const it of changes) {
        if (it.op === 'insert') inserted.push([it.intent.id, it.intent.status]);
        if (it.op === 'remove' && it.ids.includes(TASK)) await storing.promise;
      }
    });
    await c.emit(edit('before', 'tasks', '1', { title: 'a' }));
    const dropped = c.discardUnanswered(TASK);
    await vi.advanceTimersByTimeAsync(0);
    // It replaces the first one, which the store is refusing.
    const during = c.emit(edit('during', 'tasks', '1', { title: 'b' }));
    storing.resolve();
    await Promise.all([dropped, during]);
    await c.emit(edit('after', 'tasks', '1', { title: 'c' }));
    await c.flush();

    expect(sent).toEqual([]);
    expect(inserted.slice(-2)).toEqual([
      ['during', 'rejected'],
      ['after', 'rejected'],
    ]);
    expect(c.listRejects().map((it) => it.intentId)).toEqual(['during', 'after']);
  });

  it('stays with what needs its row when the store does not take the step', async () => {
    let isBroken = false;
    const { c } = await unanswered(async () => {
      if (isBroken) throw new Error('not stored');
    });
    await c.emit(edit('edit', 'tasks', '1', { title: 'mine' }));
    isBroken = true;
    await expect(c.discardUnanswered(TASK)).rejects.toThrow('not stored');
    expect(statuses(c)).toMatchObject({ edit: 'queued', 'tasks 1': 'queued' });
    expect(c.listRejects().map((it) => it.reason)).toEqual(['unanswered']);

    isBroken = false;
    await c.discardUnanswered(TASK);
    expect(c.listRejects().map((it) => [it.intentId, it.reason])).toEqual([['edit', 'refused']]);
  });
});

describe('the parent column in the schema of a store', () => {
  const sql = `CREATE TABLE tasks (id integer PRIMARY KEY, title text, revision integer);

CREATE TABLE comments (id integer PRIMARY KEY, task_id integer, title text, revision integer);
`;

  beforeEach(() => void vi.useRealTimers());

  it('refuses the write behind a refused parent', async () => {
    const schema = {
      entities: {
        comments: { id: 'id', parent: { column: 'task_id', table: 'tasks' } },
        tasks: 'id',
      },
      sql,
    } satisfies ClientSchema;
    const engine = await openEngine();
    const c = await bootCoordinator<Row, keyof typeof schema.entities>({
      engine,
      schema,
      submit: { submit: async () => REFUSED },
      workspaceId: WS,
    });
    await c.emit({ ...create('tasks', '7'), entityTable: 'tasks' });
    await c.emit({ ...create('comments', '1', { task_id: 7 }), entityTable: 'comments' });
    await c.flush();

    expect(c.listRejects().map((it) => [it.intentId, it.change])).toEqual([
      ['tasks 7', { title: 'new' }],
      ['comments 1', { task_id: 7, title: 'new' }],
    ]);
    await engine.close();
  });

  it('holds a write whose parent is spelled in another way than the id column prints it', async () => {
    const sent: string[] = [];
    const engine = await openEngine();
    const c = await bootCoordinator<Row, 'comments' | 'tasks'>({
      engine,
      schema: {
        entities: {
          comments: { id: 'id', parent: { column: 'task_id', table: 'tasks' } },
          tasks: 'id',
        },
        sql,
      },
      submit: {
        async submit({ id }) {
          sent.push(id);
          return CREATED;
        },
      },
      workspaceId: WS,
    });
    await c.emit({ ...create('comments', '1', { task_id: '07' }), entityTable: 'comments' });
    await c.emit({ ...create('tasks', '7'), entityTable: 'tasks' });
    await c.flush();
    expect(sent).toEqual(['tasks 7', 'comments 1']);
    await engine.close();
  });

  it.each([
    ['of a table that takes writes', { column: 'task_id', table: 'task' }, 'task, the parent of'],
    [
      'a column of its table',
      { column: 'taskId', table: 'tasks' },
      'the column taskId of comments',
    ],
  ])('must be %s', async (_name, parent, message) => {
    const engine = await openEngine();
    const error: unknown = await bootCoordinator<Row, 'comments' | 'tasks'>({
      engine,
      schema: { entities: { comments: { id: 'id', parent }, tasks: 'id' }, sql },
      submit: { submit: async () => REFUSED },
      workspaceId: WS,
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ClientSchemaError);
    expect(error).toMatchObject({ message: expect.stringContaining(message) });
    await engine.close();
  });
});
