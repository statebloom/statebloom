// `createOptimisticStore`: a page that shows its own writes before the worker answers. Each way the page and
// the worker can disagree is played over the real store core, engine and multi-tab runtime. Every value a
// row shows on the way is recorded, and at the end the page's rows are compared with a fresh read of the
// worker's.
import { asWorkspaceId } from '@statebloom/core';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoreHandle, WorkerLike } from './client.js';
import { createQueryBuilder } from './client-db.js';
import { openEngine, type PgliteEngine } from './engine.js';
import type { ServerResult } from './intent/machine.js';
import { createMultiTabRuntime } from './multitab/runtime.js';
import { createChannelBus, makeFakeLockManager } from './multitab/testing.js';
import { createOptimisticStore } from './optimistic-store.js';
import { optimisticEntity, type EntityOverlayDescriptor } from './projection/entity-overlay.js';
import type { OptimisticProjection } from './projection/optimistic.js';
import type { ProjectionDefinition } from './projection/registry.js';
import type { StoreEvent, TabRequest } from './protocol.js';
import { createStoreCore } from './store-core.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const SCHEMA = {
  entities: { labels: 'id', notes: 'id' },
  sql: `CREATE TABLE notes (
  id integer PRIMARY KEY,
  workspace_id uuid NOT NULL,
  title text NOT NULL,
  body text,
  rank integer NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);

CREATE TABLE labels (
  id integer PRIMARY KEY,
  workspace_id uuid NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);
`,
  version: 1,
};
type Table = keyof typeof SCHEMA.entities;

const workspaceColumn = { name: 'workspace_id', pgType: 'uuid' } as const;
const notesOverlay: EntityOverlayDescriptor<'rank'> = {
  baseTable: 'notes',
  passthroughTypes: { rank: 'integer' },
  scopeColumns: [workspaceColumn],
};
const labelsOverlay: EntityOverlayDescriptor<never> = {
  baseTable: 'labels',
  passthroughTypes: {},
  scopeColumns: [workspaceColumn],
};

interface NoteValue {
  body: string | null;
  rank: number;
  title: string;
}
interface NoteRow {
  body: string | null;
  id: number;
  optimistic: boolean;
  rank: number;
  title: string;
}
interface TitleRow {
  id: number;
  title: string;
}

const noteRows: OptimisticProjection<NoteRow, NoteValue> = {
  name: 'notes',
  optimistic: {
    apply: (row, { body = row.body, title = row.title }) => ({
      ...row,
      body,
      optimistic: true,
      title,
    }),
    key: (row) => row.id,
    table: 'notes',
  },
};
const titleRows: OptimisticProjection<TitleRow, NoteValue> = {
  name: 'titles',
  optimistic: {
    apply: (row, { title = row.title }) => ({ ...row, title }),
    key: (row) => row.id,
    table: 'notes',
  },
};

const isEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function reading<Row extends object>(
  sql: { readonly parameters: ReadonlyArray<unknown>; readonly sql: string },
  start = 0
): (engine: PgliteEngine) => Promise<{ count: number; rows: ReadonlyArray<Row>; start: number }> {
  return async (engine) => {
    const { rows } = await engine.query<Row>(sql.sql, sql.parameters);
    return { count: rows.length, rows, start };
  };
}
const notesQuery = () => {
  const qb = createQueryBuilder<object>();
  return qb
    .selectFrom(optimisticEntity(qb, notesOverlay, ['title', 'body'], ['rank']).as('t'))
    .where('t.title', 'not like', 'hidden%')
    .orderBy('t.title')
    .orderBy('t.id');
};
const notesProjection: ProjectionDefinition<unknown, NoteRow> = {
  ...noteRows,
  query: reading<NoteRow>(
    notesQuery().select(['t.id', 't.title', 't.body', 't.rank', 't.optimistic']).compile()
  ),
  rowEq: isEqual,
  tables: ['notes'],
};
/** The titles alone: a write of the title a note has already leaves its window the same. */
const titlesProjection: ProjectionDefinition<unknown, TitleRow> = {
  ...titleRows,
  query: reading<TitleRow>(notesQuery().select(['t.id', 't.title']).compile()),
  rowEq: isEqual,
  tables: ['notes'],
};
/** One the page has no declaration for. */
const plainProjection: ProjectionDefinition<unknown, TitleRow> = {
  name: 'plain',
  query: titlesProjection.query,
  rowEq: isEqual,
  tables: ['notes'],
};

const closing: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of closing.splice(0)) await close();
});

/** A row for the feed. */
const note = (id: number, title: string, revision = 1) => ({
  op: 'upsert' as const,
  row: { body: null, deleted_at: null, id, rank: 0, revision, title, workspace_id: WS },
});

let nextWrite = 0;
const write = (change: Partial<NoteValue>, id = 1, entityTable: Table = 'notes') => ({
  auditLabel: 'note.edit',
  change: change as Record<string, unknown>,
  entityId: String(id),
  entityTable,
  expectedRevision: 1,
  id: `write-${nextWrite++}`,
  ts: 1,
});

/** One data directory and the tabs on it. */
async function browser() {
  const engine = await openEngine({ dataDir: 'memory://' });
  closing.push(() => engine.close());
  const bus = createChannelBus();
  const locks = makeFakeLockManager();
  const verdicts: ServerResult<NoteValue>[] = [];

  async function tab(clientId: string) {
    /** What the page posts while its worker is blocked. */
    let held: TabRequest[] | undefined;
    const worker: WorkerLike = {
      onmessage: null,
      postMessage(message) {
        const data = structuredClone(message);
        if (held === undefined) queueMicrotask(() => runtime.handleTabRequest(data));
        else held.push(data);
      },
      terminate() {},
    };
    const runtime = createMultiTabRuntime({
      channel: bus.open(),
      clientId,
      createCore: createStoreCore<NoteValue, Table>({
        openEngine: async () => ({ ...engine, close: async () => {} }), // the next leader's too
        projections: [notesProjection, titlesProjection, plainProjection],
        schema: SCHEMA,
        submit: () => ({
          submit: () => {
            const verdict = verdicts.shift();
            return verdict === undefined ? new Promise(() => {}) : Promise.resolve(verdict);
          },
        }),
        tables: {
          labels: {
            columns: ['title'],
            overlay: labelsOverlay,
            project: null,
            workspace: 'workspace_id',
          },
          notes: {
            columns: ['title', 'body'],
            overlay: notesOverlay,
            project: null,
            workspace: 'workspace_id',
          },
        },
      }),
      dataDir: 'idb://notes',
      emitToTab(event) {
        const data = structuredClone(event);
        queueMicrotask(() => worker.onmessage?.({ data }));
      },
      locks,
    });
    const store = await createOptimisticStore<Table>({
      dataDir: 'idb://notes',
      optimistic: [noteRows, titleRows],
      schedule: (flush) => setTimeout(flush, 0),
      userId: 'user-a',
      watchdog: { startTimer: () => () => {} },
      worker,
      workspaceId: WS,
    });
    closing.unshift(() => store.destroy());
    return {
      /** Keeps what the page posts from its worker until the returned function runs. */
      block() {
        const messages: TabRequest[] = [];
        held = messages;
        return () => {
          held = undefined;
          for (const message of messages) runtime.handleTabRequest(message);
        };
      },
      store,
    };
  }
  return { tab, verdicts };
}

/** Subscribes to `name` and follows its rows, and each different value the note 1 shows. */
async function watch<Row extends TitleRow>(
  store: StoreHandle<Table>,
  name: string,
  valueOf: (row: Row) => unknown = (row) => row.title
) {
  let rows: Array<Row | null> = [];
  const seen: unknown[] = [];
  const source = store.source<object, Row>(name);
  source.subscribe({}, (delta: ProjectionDelta<Row>) => {
    if (delta.type === 'reset') rows = [...delta.result.rows];
    else if (delta.type === 'patch') for (const { pos, row } of delta.changes) rows[pos] = row;
    const shown = rows.find((row) => row?.id === 1);
    const value = shown ? valueOf(shown) : undefined;
    if (seen.length === 0 || !isEqual(seen.at(-1), value)) seen.push(value);
  });
  await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
  return {
    /** Waits until the page shows what the worker gives a fresh read. */
    async agrees(): Promise<void> {
      await vi.waitFor(async () => expect(rows).toEqual((await source.query({})).rows));
    },
    rows: () => rows,
    seen,
  };
}

/** One tab that shows the notes 1, "one", and 2, "two". */
async function opened(name = 'notes') {
  const context = await browser();
  const page = await context.tab('tab-a');
  await page.store.applyChanges('notes', [note(1, 'one'), note(2, 'two')]);
  return { ...context, ...page, notes: await watch(page.store, name) };
}

/** Runs what `emit` left for before the next paint, and nothing of the worker. */
const beforePaint = async (): Promise<void> => {
  await Promise.resolve();
};

describe('a write the worker has not answered', () => {
  it('shows at once, only in a declared projection, and once per task', async () => {
    const { block, notes, store } = await opened();
    const plain = await watch(store, 'plain');
    const unblock = block();
    const first = store.emit(write({ title: 'mine' }));
    expect(notes.seen).toEqual(['one']); // not inside `emit`
    await beforePaint();
    expect(notes.seen).toEqual(['one', 'mine']);
    expect(notes.rows()).toMatchObject([{ optimistic: true, title: 'mine' }, { title: 'two' }]);
    expect(plain.seen).toEqual(['one']);

    unblock();
    await first;
    await notes.agrees();
    await plain.agrees();
    expect(notes.seen).toEqual(['one', 'mine']);
    expect(plain.seen).toEqual(['one', 'mine']);
  });

  it('gives way to the write another tab makes later, and stays over an earlier one', async () => {
    const { store, notes, tab } = await opened();
    const other = await tab('tab-b');
    const theirs = await watch(other.store, 'notes');

    await store.emit(write({ title: 'mine' }));
    await other.store.emit(write({ title: 'theirs' }));
    await notes.agrees();
    await theirs.agrees();
    expect(notes.seen).toEqual(['one', 'mine', 'theirs']);

    const unblock = other.block();
    const later = other.store.emit(write({ title: 'last' }));
    await beforePaint();
    await store.emit(write({ title: 'earlier' }));
    await vi.waitFor(() => expect(notes.seen.at(-1)).toBe('earlier'));
    unblock();
    await later;
    await theirs.agrees();
    await notes.agrees();
    expect(theirs.seen.slice(theirs.seen.indexOf('last'))).toEqual(['last']);
    expect(notes.seen.slice(-2)).toEqual(['earlier', 'last']);
  });

  it('is dropped by write and not by row: the answer to the first keeps the second', async () => {
    const { block, notes, store } = await opened();
    const unblock = block();
    const first = store.emit(write({ title: 'first' }));
    await beforePaint();
    unblock();
    const unblockSecond = block();
    const second = store.emit(write({ title: 'second' }));
    await beforePaint();
    await first; // the worker has the first one only, and tells the page of it
    await new Promise((resolve) => setTimeout(resolve, 0));
    unblockSecond();
    await second;
    await notes.agrees();
    expect(notes.seen).toEqual(['one', 'first', 'second']);
  });

  it('leaves a column the overlay does not carry as it is, as the worker does', async () => {
    const { block, notes, store } = await opened();
    const ranks = await watch<NoteRow>(store, 'notes', (row) => row.rank);
    const unblock = block();
    const emitted = store.emit(write({ rank: 9, title: 'mine' }));
    await beforePaint();
    expect(notes.rows()[0]).toMatchObject({ rank: 0, title: 'mine' });
    unblock();
    await emitted;
    await ranks.agrees();
    await notes.agrees();
    expect(ranks.seen).toEqual([0]);
  });

  it('is applied as the store keeps it: without undefined, -0 or later changes to the object', async () => {
    const { block, notes, store } = await opened();
    const bodies = await watch<NoteRow>(store, 'notes', (row) => row.body);
    const apply = vi.spyOn(noteRows.optimistic, 'apply');
    const change = { body: undefined, rank: -0, title: 'mine' } as unknown as NoteValue;
    const unblock = block();
    const emitted = store.emit(write(change));
    change.title = 'changed after the write';
    await beforePaint();
    expect(apply.mock.calls[0]?.[1]).toStrictEqual({ rank: 0, title: 'mine' });
    unblock();
    await emitted;
    await bodies.agrees();
    await notes.agrees();
    expect(bodies.seen).toEqual([null]);
    expect(notes.seen).toEqual(['one', 'mine']);
  });

  it('keeps its row in place until the worker sorts or filters it', async () => {
    const { block, notes, store } = await opened();
    let unblock = block();
    let emitted = store.emit(write({ title: 'zzz' }));
    await beforePaint();
    expect(notes.rows().map((row) => row?.title)).toEqual(['zzz', 'two']);
    unblock();
    await emitted;
    await notes.agrees();
    expect(notes.rows().map((row) => row?.title)).toEqual(['two', 'zzz']);

    unblock = block();
    emitted = store.emit(write({ title: 'hidden' }));
    await beforePaint();
    expect(notes.rows().map((row) => row?.title)).toEqual(['two', 'hidden']);
    unblock();
    await emitted;
    await notes.agrees();
    expect(notes.rows().map((row) => row?.title)).toEqual(['two']);
    expect(notes.seen).toEqual(['one', 'zzz', 'hidden', undefined]);
  });

  it('is dropped when the store refuses it, and an earlier one stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { block, notes, store } = await opened();
    const unblock = block();
    const kept = store.emit(write({ title: 'kept' }));
    await beforePaint();
    const refused = store.emit(write({ title: 'refused \u0000' })); // jsonb takes no NUL
    await beforePaint();
    expect(notes.seen).toEqual(['one', 'kept', 'refused \u0000']);
    unblock();
    await expect(refused).rejects.toMatchObject({ failure: 'not-stored' });
    await kept;
    await notes.agrees();
    expect(notes.seen).toEqual(['one', 'kept', 'refused \u0000', 'kept']);
  });

  it('never shows when JSON or the browser cannot carry it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { notes, store } = await opened();
    for (const title of [new Date(0), () => 'mine']) {
      const refused = store.emit(write({ title: title as unknown as string }));
      await expect(refused).rejects.toMatchObject({ failure: 'not-stored' });
    }
    await notes.agrees();
    expect(notes.seen).toEqual(['one']);
  });

  it('gives way to the server row when the server refuses it later', async () => {
    const { notes, store, verdicts } = await opened();
    await store.emit(write({ title: 'mine' }));
    await notes.agrees();
    verdicts.push({ type: 'reject' });
    store.flush();
    await vi.waitFor(() => expect(notes.seen.at(-1)).toBe('one'));
    await notes.agrees();
    expect(notes.seen).toEqual(['one', 'mine', 'one']);
  });

  it('stays while the leader changes, also in a subscription opened meanwhile', async () => {
    const { store: leading, tab } = await opened();
    const { store } = await tab('tab-b');
    const notes = await watch(store, 'notes');
    const closed = leading.destroy(); // it takes no further request
    const emitted = store.emit(write({ title: 'mine' }));
    await beforePaint();
    const late = await watch(store, 'notes');
    await closed;
    await emitted;
    await notes.agrees();
    await late.agrees();
    expect(notes.seen).toEqual(['one', 'mine']);
    expect(late.seen).toEqual(['mine']);
  });

  it('is dropped when the worker names it without a change of the window', async () => {
    const { notes, store, tab } = await opened('titles');
    const other = await tab('tab-b');
    await store.emit(write({ title: 'one' }));
    await notes.agrees();
    await other.store.emit(write({ title: 'theirs' }));
    await notes.agrees();
    expect(notes.seen).toEqual(['one', 'theirs']);
  });

  it('ends in a subscription opened after it whose first query failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { block, store } = await opened();
    const unblock = block();
    const first = store.emit(write({ title: 'first' }));
    vi.spyOn(titlesProjection, 'query').mockRejectedValueOnce(new Error('once'));
    let rows: Array<TitleRow | null> = [];
    const source = store.source<object, TitleRow>('titles');
    source.subscribe({}, (delta: ProjectionDelta<TitleRow>) => {
      if (delta.type === 'reset') rows = [...delta.result.rows];
      else if (delta.type === 'patch') for (const { pos, row } of delta.changes) rows[pos] = row;
    });
    unblock();
    await first;
    await store.emit(write({ title: 'second' }));
    await vi.waitFor(async () => expect(rows).toEqual((await source.query({})).rows));
    expect(rows).toMatchObject([{ title: 'second' }, { title: 'two' }]);
  });

  it('leaves the row with the same id in another table alone', async () => {
    const { block, notes, store } = await opened();
    const unblock = block();
    const emitted = store.emit(write({ title: 'a label' }, 1, 'labels'));
    await beforePaint();
    unblock();
    await emitted;
    await notes.agrees();
    expect(notes.seen).toEqual(['one']);
  });

  it('leaves the row as the worker sent it when `apply` throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { notes, store } = await opened();
    vi.spyOn(noteRows.optimistic, 'apply').mockImplementation(() => {
      throw new Error('a mistake');
    });
    await store.emit(write({ title: 'mine' }));
    await notes.agrees();
    expect(notes.seen).toEqual(['one', 'mine']);
    expect(error).toHaveBeenCalled();
  });
});

// What the runtime cannot be made to do at a chosen moment, with the worker's part written out.
describe('a worker that stops halfway', () => {
  interface Scripted {
    readonly answer: (event: StoreEvent) => void;
    readonly emitted: Promise<void>;
    readonly id: string;
    /** Subscribes once more. */
    readonly open: () => Pick<Scripted, 'seen' | 'subscribe'>;
    readonly seen: string[];
    readonly subscribe: Extract<TabRequest, { kind: 'subscribe' }>;
    readonly tick: () => void;
  }
  const whole = (title: string) =>
    ({ result: { count: 1, rows: [{ id: 1, title }], start: 0 }, type: 'reset' }) as const;

  /** A page that shows "one" and has written "mine". */
  async function written(): Promise<Scripted> {
    const posted: TabRequest[] = [];
    let tick = (): void => {};
    const worker: WorkerLike = {
      onmessage: null,
      postMessage(message) {
        posted.push(message);
        if (message.kind === 'boot') {
          answer({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
        }
      },
      terminate() {},
    };
    const answer = (data: StoreEvent): void => worker.onmessage?.({ data });
    const store = await createOptimisticStore<Table>({
      dataDir: 'memory://',
      optimistic: [titleRows],
      schedule: (flush) => flush(),
      userId: 'user-a',
      watchdog: {
        missThreshold: 1,
        startTimer(run) {
          tick = run;
          return () => {};
        },
      },
      worker,
      workspaceId: WS,
    });
    const open = () => {
      const seen: string[] = [];
      store.source<object, TitleRow>('titles').subscribe({}, (delta) => {
        if (delta.type === 'reset') seen.push(...delta.result.rows.map((row) => row.title));
        if (delta.type === 'patch') seen.push(...delta.changes.map(({ row }) => row?.title ?? ''));
      });
      const subscribe = posted.findLast((message) => message.kind === 'subscribe');
      if (subscribe?.kind !== 'subscribe') throw new Error('nothing was subscribed to');
      return { seen, subscribe };
    };
    const { seen, subscribe } = open();
    const { requestId = '', subscriptionId } = subscribe;
    answer({ delta: whole('one'), kind: 'delta', requestId, subscriptionId });
    const spec = write({ title: 'mine' });
    const emitted = store.emit(spec);
    expect(seen).toEqual(['one', 'mine']);
    return { answer, emitted, id: spec.id, open, seen, subscribe, tick: () => tick() };
  }

  it('after storing the write: the window of the next leader ends it, and none before', async () => {
    const { answer, emitted, id, seen, subscribe } = await written();
    const { requestId = '', subscriptionId } = subscribe;
    answer({ intentId: id, kind: 'emitted' });
    await emitted;
    // Read before the write was stored: it does not name it.
    answer({ delta: whole('one'), kind: 'delta', subscriptionId });
    expect(new Set(seen.slice(1))).toEqual(new Set(['mine']));
    // The next leader answers the subscription again. Its log has a later write of another tab too.
    answer({ delta: whole('theirs'), kind: 'delta', requestId, subscriptionId });
    expect(seen.at(-1)).toBe('theirs');
  });

  it('before storing the write: it stays over the first rows of a subscription whose query failed', async () => {
    const { answer, emitted, id, open } = await written();
    const { seen, subscribe } = open();
    const { subscriptionId } = subscribe;
    // Not the answer to the `subscribe`, which was an error: a read that a later change caused.
    answer({ delta: whole('one'), kind: 'delta', subscriptionId });
    expect(seen).toEqual(['mine']);
    answer({ intentId: id, kind: 'emitted' });
    await emitted;
    // Read before the write was stored as well.
    answer({ delta: whole('one'), kind: 'delta', subscriptionId });
    expect(seen.at(-1)).toBe('mine');
    answer({ delta: whole('mine'), kind: 'delta', subscriptionId, writes: [id] });
    answer({ delta: whole('theirs'), kind: 'delta', subscriptionId });
    expect(new Set(seen)).toEqual(new Set(['mine', 'theirs']));
    expect(seen.at(-1)).toBe('theirs');
  });

  it('before answering: the row goes back when `emit` rejects', async () => {
    const { answer, emitted, id, seen, subscribe, tick } = await written();
    tick(); // asks
    tick(); // and has no answer
    await expect(emitted).rejects.toMatchObject({ failure: 'unresponsive' });
    expect(seen).toEqual(['one', 'mine', 'one']);
    // It had stored the write after all.
    const { subscriptionId } = subscribe;
    answer({ delta: whole('mine'), kind: 'delta', subscriptionId, writes: [id] });
    expect(seen.at(-1)).toBe('mine');
  });
});
