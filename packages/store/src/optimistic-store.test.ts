// `createOptimisticStore`: a page that shows its own writes before the worker answers. Each way the page and
// the worker can disagree is played over the real store core and engine. Every value a
// row shows on the way is recorded, and at the end the page's rows are compared with a fresh read of the
// worker's.
import { asWorkspaceId } from '@statebloom/core';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoreHandle, WorkerLike } from './client.js';
import { createQueryBuilder } from './client-db.js';
import { ClientSchemaError } from './client-schema-error.js';
import { openEngine, type PgliteEngine } from './engine.js';
import type { ServerResult } from './intent/machine.js';
import { runStoreCore } from './run-store-core.js';
import { createOptimisticStore } from './optimistic-store.js';
import { optimisticEntity, type EntityOverlayDefinition } from './projection/entity-overlay.js';
import type { OptimisticProjection } from './projection/optimistic.js';
import type {
  CoordinatorProjectionDefinition,
  ProjectionDefinition,
  RegisteredProjection,
} from './projection/registry.js';
import type { StoreEvent, StoreRequest } from './protocol.js';
import { createStoreCore } from './store-core.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const SCHEMA = {
  entities: { labels: 'id', notes: 'id', tags: 'id' },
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

CREATE TABLE tags (
  id text PRIMARY KEY,
  workspace_id uuid NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);
`,
};
type Table = keyof typeof SCHEMA.entities;

const workspaceColumn = { name: 'workspace_id', pgType: 'uuid' } as const;
const notesOverlay: EntityOverlayDefinition<'rank'> = {
  baseTable: 'notes',
  passthroughTypes: { rank: 'integer' },
  scopeColumns: [workspaceColumn],
};
const labelsOverlay: EntityOverlayDefinition<never> = {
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
const tagRows: OptimisticProjection<{ id: string; title: string }, NoteValue> = {
  name: 'tags',
  optimistic: {
    apply: (row, { title = row.title }) => ({ ...row, title }),
    key: (row) => row.id,
    table: 'tags',
  },
};
const tagsProjection: ProjectionDefinition<unknown, { id: string; title: string }> = {
  ...tagRows,
  query: async (engine) => {
    const { rows } = await engine.query<{ id: string; title: string }>(
      'SELECT id, title FROM tags ORDER BY id'
    );
    return { count: rows.length, rows, start: 0 };
  },
  rowEq: isEqual,
  tables: ['tags'],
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
  op: 'update' as const,
  expectedRevision: 1,
  id: `write-${nextWrite++}`,
  createdAt: 1,
});

/** A page over a store core in this process, whose messages are copied. */
async function openPage({
  declared = [noteRows, titleRows],
  projections = [notesProjection, titlesProjection, plainProjection],
}: {
  declared?: ReadonlyArray<OptimisticProjection<unknown>>;
  projections?: ReadonlyArray<RegisteredProjection<never, unknown>>;
} = {}) {
  const engine = await openEngine();
  const verdicts: ServerResult<NoteValue>[] = [];
  /** What the page posts while its worker is blocked. */
  let held: StoreRequest[] | undefined;
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(message) {
      const data = structuredClone(message);
      if (held === undefined) queueMicrotask(() => handle(data));
      else held.push(data);
    },
    terminate() {},
  };
  const handle = runStoreCore(
    createStoreCore<NoteValue, Table>({
      openEngine: async () => engine,
      projections,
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
        tags: {
          columns: ['title'],
          overlay: { baseTable: 'tags', passthroughTypes: {}, scopeColumns: [workspaceColumn] },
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
    (event) => {
      const data = structuredClone(event);
      queueMicrotask(() => worker.onmessage?.({ data }));
    }
  );
  let tick = (): void => {};
  const store = await createOptimisticStore<Table>({
    optimistic: declared,
    schedule: (flush) => setTimeout(flush, 0),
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
  }).catch(async (error: unknown) => {
    await engine.close();
    throw error;
  });
  closing.push(() => store.dispose());
  return {
    /** Keeps what the page posts from its worker until the returned function runs. */
    block() {
      const messages: StoreRequest[] = [];
      held = messages;
      return () => {
        held = undefined;
        for (const message of messages) handle(message);
      };
    },
    store,
    /** The time the page waits for a sign of its worker is over. */
    tick: () => tick(),
    verdicts,
  };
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
    if (delta.kind === 'reset') rows = [...delta.result.rows];
    else if (delta.kind === 'patch') for (const { pos, row } of delta.changes) rows[pos] = row;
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

/** A page that shows the notes 1, "one", and 2, "two". */
async function opened(name = 'notes') {
  const page = await openPage();
  await page.store.applyChanges('notes', [note(1, 'one'), note(2, 'two')]);
  return { ...page, notes: await watch(page.store, name) };
}

/** Runs what `emit` left for before the next paint, and nothing of the worker. */
const beforePaint = async (): Promise<void> => {
  await Promise.resolve();
};

describe('a write the worker has not answered', () => {
  it('to an integer id spelled with a leading zero shows in the row the id names', async () => {
    const { block, notes, store } = await opened();
    const unblock = block();
    const emitted = store.emit({ ...write({ title: 'mine' }), entityId: '01' });
    await beforePaint();
    expect(notes.seen).toEqual(['one', 'mine']);
    unblock();
    await emitted;
  });

  it('to a text id shows in no row that only reads as the same number', async () => {
    const { block, store } = await openPage({
      declared: [tagRows],
      projections: [tagsProjection],
    });
    await store.applyChanges('tags', [
      {
        op: 'upsert',
        row: { deleted_at: null, id: '8', revision: 1, title: 'eight', workspace_id: WS },
      },
    ]);
    let shown: ReadonlyArray<string | undefined> = [];
    store.source<object, { id: string; title: string }>('tags').subscribe({}, (delta) => {
      if (delta.kind === 'reset') shown = delta.result.rows.map((row) => row?.title);
      else if (delta.kind === 'patch') shown = delta.changes.map(({ row }) => row?.title);
    });
    await vi.waitFor(() => expect(shown).toEqual(['eight']));
    const unblock = block();
    const emitted = store.emit({ ...write({ title: 'other' }, 8, 'tags'), entityId: '08' });
    await beforePaint();
    expect(shown).toEqual(['eight']);
    unblock();
    await emitted;
  });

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

  it('stays over a row that somebody else wrote before it, and gives way to one written after it', async () => {
    const { block, notes, store, verdicts } = await opened();
    const unblock = block();
    const emitted = store.emit(write({ title: 'mine' }));
    await beforePaint();
    unblock();
    // Another tab's write reaches this one through the server's feed.
    await store.applyChanges('notes', [note(1, 'earlier')]);
    await emitted;
    await notes.agrees();
    expect(notes.seen).toEqual(['one', 'mine']);

    verdicts.push({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    store.flush();
    await vi.waitFor(async () => expect((await store.syncState()).pending).toBe(0));
    await store.applyChanges('notes', [note(1, 'later', 3)]);
    await notes.agrees();
    expect(notes.seen).toEqual(['one', 'mine', 'later']);
  });

  it('shows no row of what was revoked before it', async () => {
    const { block, notes, store } = await opened();
    await store.revokeWorkspace(WS);
    expect(notes.rows()).toEqual([]);
    block();
    void store.emit(write({ title: 'mine' })).catch(() => {});
    await beforePaint();
    expect(notes.seen).toEqual(['one', undefined]);
  });

  it('goes back when the worker stops before answering, and shows again if it was stored after all', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { block, notes, store, tick } = await opened();
    const unblock = block();
    const emitted = store.emit(write({ title: 'mine' }));
    await beforePaint();
    tick(); // asks
    tick(); // and has no answer
    await expect(emitted).rejects.toMatchObject({ failure: 'unresponsive' });
    await vi.waitFor(() => expect(notes.seen).toEqual(['one', 'mine', 'one']));

    unblock(); // it was busy, and stores the write now
    await vi.waitFor(() => expect(notes.seen.at(-1)).toBe('mine'));
    await notes.agrees();
    expect(notes.seen).toEqual(['one', 'mine', 'one', 'mine']);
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

  it('takes the row out of the window when it deletes it, before the server answers', async () => {
    const { store, verdicts } = await openPage();
    await store.applyChanges('notes', [note(1, 'one'), note(2, 'two')]);
    const page = await watch<NoteRow>(store, 'notes');
    await store.emit({ ...write({}), op: 'delete' });
    await page.agrees();
    expect(page.seen).toEqual(['one', undefined]);

    verdicts.push({ kind: 'reject' });
    await store.flush();
    await vi.waitFor(() => expect(page.seen).toEqual(['one', undefined, 'one']));
    await page.agrees();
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
    verdicts.push({ kind: 'reject' });
    store.flush();
    await vi.waitFor(() => expect(notes.seen.at(-1)).toBe('one'));
    await notes.agrees();
    expect(notes.seen).toEqual(['one', 'mine', 'one']);
  });

  it('is dropped when the worker names it without a change of the window', async () => {
    const { notes, store, verdicts } = await opened('titles');
    verdicts.push({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
    await store.emit(write({ title: 'one' }));
    await notes.agrees();
    store.flush();
    await store.applyChanges('notes', [note(1, 'theirs', 3)]);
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
      if (delta.kind === 'reset') rows = [...delta.result.rows];
      else if (delta.kind === 'patch') for (const { pos, row } of delta.changes) rows[pos] = row;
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

describe('a page and a worker that disagree about a projection', () => {
  const { optimistic: _optimistic, ...unspread } = notesProjection;
  const list: CoordinatorProjectionDefinition<never, unknown> = {
    kind: 'coordinator',
    name: 'list',
    project: () => ({ count: 0, rows: [], start: 0 }),
    rowEq: isEqual,
  };
  const about = (name: string, table: string): OptimisticProjection<NoteRow, NoteValue> => ({
    name,
    optimistic: { ...noteRows.optimistic, table },
  });

  it.each([
    [
      'the worker did not spread it, and is not re-run for its table',
      noteRows,
      { ...unspread, tables: ['labels'] },
      /projection notes .*without `optimistic`/,
    ],
    ['the worker has no such name', about('notez', 'notes'), notesProjection, /notez .*no proj/],
    ['another table', about('notes', 'labels'), notesProjection, /labels, .*for the table notes/],
    ['an unknown table', about('notes', 'note'), notesProjection, /table note, .*table notes/],
    ['it is a coordinator projection', about('list', 'notes'), list, /list .*without `optimistic`/],
  ] as const)('fails the boot: %s', async (_name, declared, projection, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const error: unknown = await openPage({
      declared: [declared],
      projections: [projection],
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ClientSchemaError);
    expect(error).toMatchObject({ message: expect.stringMatching(message) });
  });

  it('is refused on the page for a name it declares twice, and ends the worker', async () => {
    const worker = { onmessage: null, postMessage: vi.fn(), terminate: vi.fn() };
    const boot = createOptimisticStore<Table>({
      optimistic: [noteRows, titleRows, about('notes', 'labels')],
      userId: 'user-a',
      worker,
      workspaceId: WS,
    });
    await expect(boot).rejects.toThrow('the projection notes twice');
    await expect(boot).rejects.toBeInstanceOf(ClientSchemaError);
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalled();
  });
});

describe('what waits for a frame when a write shows', () => {
  it('goes on waiting for it: the rows of another subscription, and a window', async () => {
    const posted: StoreRequest[] = [];
    const frames: Array<() => void> = [];
    const runFrame = (): void => {
      for (const frame of frames.splice(0)) frame();
    };
    const worker: WorkerLike = {
      onmessage: null,
      postMessage(message) {
        posted.push(message);
        if (message.kind === 'boot') {
          answer({ kind: 'ready', timing: { phases: {}, totalMs: 0 } });
        }
      },
      terminate() {},
    };
    const answer = (data: StoreEvent): void => worker.onmessage?.({ data });
    const store = await createOptimisticStore<Table>({
      optimistic: [titleRows],
      schedule: (flush) => frames.push(flush),
      userId: 'user-a',
      watchdog: { startTimer: () => () => {} },
      worker,
      workspaceId: WS,
    });
    const seen = { plain: 0, titles: 0 };
    const plain = store.source<object, TitleRow>('plain');
    store.source<object, TitleRow>('titles').subscribe({}, () => (seen.titles += 1));
    plain.subscribe({}, () => (seen.plain += 1));
    const [titlesId = '', plainId = ''] = posted.flatMap((it) =>
      it.kind === 'subscribe' ? [it.subscriptionId] : []
    );
    const rows = (subscriptionId: string): void =>
      answer({
        delta: { kind: 'reset', result: { count: 1, rows: [{ id: 1, title: 'one' }], start: 0 } },
        kind: 'delta',
        subscriptionId,
      });
    const windows = () => posted.filter((it) => it.kind === 'setWindow').length;
    rows(titlesId);
    runFrame();
    expect(seen).toEqual({ plain: 0, titles: 1 });

    rows(plainId);
    plain.setWindow?.(0, 5);
    void store.emit(write({ title: 'mine' }));
    await beforePaint();
    expect(seen).toEqual({ plain: 0, titles: 2 });
    expect(windows()).toBe(0);
    runFrame();
    expect(seen).toEqual({ plain: 1, titles: 2 });
    expect(windows()).toBe(1);
  });
});

// What the core cannot be made to do at a chosen moment, with the worker's part written out.
describe('a write the worker has not stored', () => {
  interface Scripted {
    readonly answer: (event: StoreEvent) => void;
    readonly emitted: Promise<void>;
    readonly id: string;
    /** Subscribes once more. */
    readonly open: () => {
      readonly seen: string[];
      readonly subscribe: Extract<StoreRequest, { kind: 'subscribe' }>;
    };
  }
  const whole = (title: string) =>
    ({ result: { count: 1, rows: [{ id: 1, title }], start: 0 }, kind: 'reset' }) as const;

  /** A page that shows "one" and has written "mine". */
  async function written(): Promise<Scripted> {
    const posted: StoreRequest[] = [];
    const worker: WorkerLike = {
      onmessage: null,
      postMessage(message) {
        posted.push(message);
        if (message.kind === 'boot') {
          answer({ kind: 'ready', timing: { phases: {}, totalMs: 0 } });
        }
      },
      terminate() {},
    };
    const answer = (data: StoreEvent): void => worker.onmessage?.({ data });
    const store = await createOptimisticStore<Table>({
      optimistic: [titleRows],
      schedule: (flush) => flush(),
      userId: 'user-a',
      watchdog: { startTimer: () => () => {} },
      worker,
      workspaceId: WS,
    });
    const open = () => {
      const seen: string[] = [];
      store.source<object, TitleRow>('titles').subscribe({}, (delta) => {
        if (delta.kind === 'reset') seen.push(...delta.result.rows.map((row) => row.title));
        if (delta.kind === 'patch') seen.push(...delta.changes.map(({ row }) => row?.title ?? ''));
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
    return { answer, emitted, id: spec.id, open };
  }

  it('stays over the first rows of a subscription whose query failed', async () => {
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
});
