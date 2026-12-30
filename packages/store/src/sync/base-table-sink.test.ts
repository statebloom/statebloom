// `createBaseTableSink`, the SyncSink that writes the feed's rows into an overlay's base table.
// The property under test is that the table never moves to an older revision and that it follows
// the feed's deletes and resets, alone and under `createSyncBackSink`, where the table and the
// coordinator's base must end every batch, failed or not, on the same rows.
import { afterEach, describe, expect, it } from 'vitest';
import { asEntityId, asWorkspaceId } from '@statebloom/core';
import { openEngine, type PgliteEngine } from '../engine.js';
import { createSyncBackSink } from '../intent/bindings.js';
import { createWritePathCoordinator } from '../intent/coordinator.js';
import type { IntentPersistence } from '../intent/store.js';
import { quoteIdent, STAGED_ROWS_TABLE } from '../store-tables.js';
import { createBaseTableSink } from './base-table-sink.js';
import type { RowChange } from './sync-source.js';

interface Note {
  title: string;
}

const SCHEMA = `
CREATE TABLE notes (
  id text PRIMARY KEY,
  revision integer NOT NULL,
  title text NOT NULL,
  pinned boolean
);
CREATE TABLE "Saved ""Marks""" (
  "Key" text PRIMARY KEY,
  "Rev" integer NOT NULL,
  "select" text,
  "Order" integer
);
`;

const NOTES = { table: 'notes', columns: ['title', 'pinned'] };

let engine: PgliteEngine | undefined;

afterEach(async () => {
  await engine?.close();
  engine = undefined;
});

async function store(): Promise<PgliteEngine> {
  engine = await openEngine();
  await engine.exec(SCHEMA);
  return engine;
}

async function notes(db: PgliteEngine) {
  return (
    await db.query<{ id: string; pinned: boolean | null; revision: number; title: string }>(
      'SELECT id, revision, title, pinned FROM notes ORDER BY id'
    )
  ).rows;
}

const note = (id: string, revision: number, title: string) => ({ id, revision, title });

describe('createBaseTableSink', () => {
  it('ignores a row older than the stored one and replaces it at an equal or newer revision', async () => {
    const db = await store();
    const sink = createBaseTableSink(db, [NOTES]);

    await sink.applyChanges('notes', [{ op: 'upsert', row: note('a', 2, 'second') }]);
    await sink.applyChanges('notes', [{ op: 'upsert', row: note('a', 1, 'first') }]);
    expect(await notes(db)).toEqual([{ id: 'a', revision: 2, title: 'second', pinned: null }]);

    await sink.applyChanges('notes', [{ op: 'upsert', row: note('a', 2, 'second again') }]);
    expect(await notes(db)).toEqual([
      { id: 'a', revision: 2, title: 'second again', pinned: null },
    ]);

    // Newest first in one batch: the older row after it is ignored too.
    await sink.applyChanges('notes', [
      { op: 'upsert', row: { ...note('a', 4, 'fourth'), pinned: true } },
      { op: 'upsert', row: note('a', 3, 'third') },
    ]);
    expect(await notes(db)).toEqual([{ id: 'a', revision: 4, title: 'fourth', pinned: true }]);
  });

  it('applies a delete whatever the revision, and a reset empties the table before the rows after it', async () => {
    const db = await store();
    const sink = createBaseTableSink(db, [NOTES]);
    await sink.applyChanges('notes', [
      { op: 'upsert', row: note('a', 5, 'a') },
      { op: 'upsert', row: note('b', 1, 'b') },
      { op: 'upsert', row: note('c', 1, 'c') },
    ]);

    await sink.applyChanges('notes', [{ op: 'delete', key: { id: 'a' } }]);
    expect((await notes(db)).map((row) => row.id)).toEqual(['b', 'c']);

    // A row re-created after its delete in one batch is inserted at any revision.
    await sink.applyChanges('notes', [
      { op: 'delete', key: { id: 'b' } },
      { op: 'upsert', row: note('b', 1, 'b again') },
    ]);
    expect((await notes(db)).map((row) => row.title)).toEqual(['b again', 'c']);

    await sink.applyChanges('notes', [
      { op: 'upsert', row: note('d', 1, 'before the reset') },
      { op: 'reset' },
      { op: 'upsert', row: note('c', 1, 'c from the snapshot') },
    ]);
    expect(await notes(db)).toEqual([
      { id: 'c', revision: 1, title: 'c from the snapshot', pinned: null },
    ]);
  });

  it('quotes the table and column names it is given', async () => {
    const db = await store();
    const sink = createBaseTableSink(db, [
      {
        table: 'Saved "Marks"',
        idColumn: 'Key',
        revisionColumn: 'Rev',
        columns: ['select', 'Order'],
      },
    ]);

    await sink.applyChanges('Saved "Marks"', [
      { op: 'upsert', row: { Key: 'k1', Rev: 2, select: 'two', Order: 2 } },
      { op: 'upsert', row: { Key: 'k1', Rev: 1, select: 'one', Order: 1 } },
      { op: 'upsert', row: { Key: 'k2', Rev: 1, select: 'gone', Order: 3 } },
      { op: 'delete', key: { Key: 'k2' } },
    ]);

    const rows = await db.query('SELECT * FROM "Saved ""Marks"""');
    expect(rows.rows).toEqual([{ Key: 'k1', Rev: 2, select: 'two', Order: 2 }]);
  });

  it('writes nothing of a batch with an upsert whose revision is missing or below 1', async () => {
    const db = await store();
    const sink = createBaseTableSink(db, [NOTES]);

    for (const revision of [0, undefined, '3']) {
      await expect(
        sink.applyChanges('notes', [
          { op: 'upsert', row: note('a', 1, 'a') },
          { op: 'upsert', row: { id: 'b', revision, title: 'b' } },
        ])
      ).rejects.toThrow(/"revision" of 1 or more/);
    }
    expect(await notes(db)).toEqual([]);
  });

  it('refuses a batch for a table it was not given', async () => {
    const db = await store();
    const sink = createBaseTableSink(db, [NOTES]);

    await expect(
      sink.applyChanges('tasks', [{ op: 'upsert', row: note('a', 1, 'a') }])
    ).rejects.toThrow(/no entry for table "tasks"/);
  });
});

describe('createBaseTableSink with a batch of several chunks', () => {
  const upsert = (id: string, revision = 1, title = id): RowChange => ({
    op: 'upsert',
    row: note(id, revision, title),
  });
  const titles = async (db: PgliteEngine) => (await notes(db)).map((row) => row.title);

  /** Applies `batch` in chunks of 2 rows, and gives the titles in the table between the chunks. */
  async function between(db: PgliteEngine, batch: ReadonlyArray<RowChange>): Promise<string[][]> {
    const seen: string[][] = [];
    const sink = createBaseTableSink(db, [NOTES], { chunkRows: 2 });
    await sink.applyChanges('notes', batch, async () => {
      seen.push(await titles(db));
    });
    return seen;
  }

  it('shows the rows of each chunk, and awaits the pause before each after the first', async () => {
    const db = await store();
    const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => upsert(id));
    expect(await between(db, rows)).toEqual([
      ['a', 'b'],
      ['a', 'b', 'c', 'd'],
    ]);
    expect(await titles(db)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(await between(db, rows.slice(0, 2))).toEqual([]);
  });

  it('keeps the old rows until the snapshot is complete, then applies what follows it', async () => {
    const db = await store();
    await between(db, [upsert('old', 9), upsert('a', 9, 'old a')]);
    const seen = await between(db, [
      upsert('before'),
      { op: 'reset' },
      upsert('gone with the next reset'),
      { op: 'reset' },
      upsert('a', 2, 'second'),
      upsert('a', 1, 'first'), // older: ignored among the staged rows too
      upsert('b'),
      { op: 'delete', key: { id: 'b' } },
      upsert('c'),
      { op: 'snapshot-end' },
      { op: 'delete', key: { id: 'c' } },
      upsert('d'),
      upsert('e'),
    ]);
    const old = ['old a', 'old'];
    expect(seen).toEqual([old, old, old, ['second', 'c'], ['second', 'd']]);
    expect(await titles(db)).toEqual(['second', 'd', 'e']);
    const staged = await db.query('SELECT to_regclass($1) AS name', [STAGED_ROWS_TABLE]);
    expect(staged.rows).toEqual([{ name: null }]);
  });

  it('replaces the table at the end of a batch without a marker, and the next batch adds to it', async () => {
    const db = await store();
    await between(db, [upsert('old')]);
    const seen = await between(db, [{ op: 'reset' }, upsert('a'), upsert('b'), upsert('c')]);
    expect(seen).toEqual([['old'], ['old']]);
    await between(db, [upsert('d'), { op: 'snapshot-end' }]);
    expect(await titles(db)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('replaces the rows by those of a small snapshot in one transaction', async () => {
    const db = await store();
    await between(db, [upsert('old')]);
    const seen = await between(db, [
      { op: 'reset' },
      upsert('a'),
      upsert('b'),
      { op: 'snapshot-end' },
      upsert('c'),
    ]);
    expect(seen).toEqual([['a', 'b']]);
    expect(await titles(db)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the table when a chunk of a snapshot fails, and applies it when it is delivered again', async () => {
    const db = await store();
    await between(db, [upsert('old')]);
    const snapshot = (title: string | null): RowChange[] => [
      { op: 'reset' },
      upsert('a'),
      upsert('b'),
      { op: 'upsert', row: { id: 'c', revision: 1, title } }, // `title` is NOT NULL
    ];
    await expect(between(db, snapshot(null))).rejects.toThrow(/title/);
    expect(await titles(db)).toEqual(['old']);
    await between(db, snapshot('c'));
    expect(await titles(db)).toEqual(['a', 'b', 'c']);
  });

  it('keeps every value of a staged row, and quotes the names', async () => {
    const db = await store();
    const name = 'Typed "Rows"';
    const quoted = quoteIdent(name);
    await db.exec(`CREATE TABLE ${quoted} (
      "Key" uuid PRIMARY KEY, "Rev" integer NOT NULL, at timestamptz, short varchar(5),
      tags text[], data jsonb, amount numeric(20, 3), "order" bigint, extra text DEFAULT 'default');`);
    const batch: ReadonlyArray<RowChange> = [
      { op: 'reset' },
      ...[1, 2, 3].map((n): RowChange => ({
        op: 'upsert',
        row: {
          Key: `00000000-0000-4000-8000-00000000000${n}`,
          Rev: 1,
          amount: '12345678901234567.125',
          at: new Date(0),
          data: { nested: ['"', null] },
          order: 9_007_199_254_740_993n,
          short: 'abcde',
          tags: ['x', 'y,z'],
        },
      })),
    ];
    const columns = ['at', 'short', 'tags', 'data', 'amount', 'order'];
    const entry = { columns, idColumn: 'Key', revisionColumn: 'Rev', table: name };
    const apply = async (chunkRows: number) => {
      await createBaseTableSink(db, [entry], { chunkRows }).applyChanges(name, batch);
      return (await db.query(`SELECT * FROM ${quoted} ORDER BY "Key"`)).rows;
    };
    const direct = await apply(100);
    expect(direct).toHaveLength(3);
    expect(await apply(1)).toEqual(direct);
    expect(await apply(2)).toEqual(direct); // two rows in one statement
  });

  it('ends in the table that the changes give one after the other, however they fall into chunks', async () => {
    const db = await store();
    await db.exec(
      'CREATE TABLE marks (id uuid PRIMARY KEY, revision integer NOT NULL, title text)'
    );
    const id = (n: number): string => `ABCDEF00-0000-4000-8000-00000000000${n}`;
    const mark = (n: number, revision: number, title: string): RowChange => ({
      op: 'upsert',
      row: { id: id(n), revision, title },
    });
    const remove = (n: number): RowChange => ({ op: 'delete', key: { id: id(n).toLowerCase() } });
    const batch: ReadonlyArray<RowChange> = [
      { op: 'reset' },
      mark(1, 1, 'older'),
      mark(1, 3, 'newest'),
      mark(1, 2, 'late'),
      mark(2, 2, 'first of two'),
      mark(2, 2, 'second of two'),
      mark(3, 9, 'deleted'),
      remove(3),
      mark(4, 9, 'deleted'),
      remove(4),
      mark(4, 1, 'made again'),
      mark(5, 1, 'five'),
      remove(6),
      mark(6, 1, 'six'),
      // The same key in another spelling.
      { op: 'upsert', row: { id: id(5).toLowerCase(), revision: 2, title: 'five again' } },
    ];
    const apply = async (chunkRows: number) => {
      const entry = { columns: ['title'], table: 'marks' };
      await createBaseTableSink(db, [entry], { chunkRows }).applyChanges('marks', batch);
      return (await db.query<{ title: string }>('SELECT * FROM marks ORDER BY id')).rows;
    };
    const direct = await apply(100);
    expect(direct.map((row) => row.title)).toEqual([
      'newest',
      'second of two',
      'made again',
      'five again',
      'six',
    ]);
    for (const chunkRows of [1, 2, 3, 5, 12]) expect(await apply(chunkRows)).toEqual(direct);
  });

  it('stages a wide row in as many statements as its parameters need', async () => {
    const db = await store();
    const columns = Array.from({ length: 1598 - 4 }, (_, n) => `c${n}`);
    await db.exec(`CREATE TABLE wide (id integer PRIMARY KEY, revision integer NOT NULL,
      ${columns.map((column) => `${column} text`).join(', ')});`);
    const rows = Array.from({ length: 45 }, (_, n): RowChange => ({
      op: 'upsert',
      row: { c0: `first ${n}`, c1593: `last ${n}`, id: n, revision: 1 },
    }));
    await createBaseTableSink(db, [{ columns, table: 'wide' }], { chunkRows: 44 }).applyChanges(
      'wide',
      [{ op: 'reset' }, ...rows]
    );
    const read = await db.query('SELECT id, c0, c1593 FROM wide ORDER BY id');
    expect(read.rows).toEqual(
      rows.map((_, n) => ({ c0: `first ${n}`, c1593: `last ${n}`, id: n }))
    );
  });

  it('applies two batches asked for at once one after the other', async () => {
    const db = await store();
    const sink = createBaseTableSink(db, [NOTES], { chunkRows: 1 });
    await Promise.all([
      sink.applyChanges('notes', [{ op: 'reset' }, upsert('a'), upsert('b')]),
      sink.applyChanges('notes', [{ op: 'reset' }, upsert('c'), upsert('d')]),
      sink.applyChanges('notes', [{ op: 'delete', key: { id: 'c' } }, upsert('e')]),
    ]);
    expect(await titles(db)).toEqual(['d', 'e']);
  });
});

describe('createBaseTableSink under createSyncBackSink', () => {
  const A = asEntityId('a');

  async function setup() {
    const db = await store();
    const persistence: IntentPersistence<Note> = {
      write: async () => {},
    };
    const coordinator = createWritePathCoordinator<Note, string>({
      entities: { notes: 'id' },
      workspaceId: asWorkspaceId('11111111-1111-1111-1111-111111111111'),
      persistence,
      submit: { submit: async () => ({ type: 'ack', serverRevision: 2, rebaseSiblings: false }) },
    });
    const sink = createSyncBackSink<Note>(createBaseTableSink(db, [NOTES]), coordinator, {
      overlayTable: 'notes',
    });
    const coordinatorBase = () =>
      [...coordinator.snapshot().base.values()].map((row) => ({
        id: row.entityId,
        revision: row.revision,
      }));
    const tableBase = async () => (await notes(db)).map(({ id, revision }) => ({ id, revision }));
    return { coordinatorBase, db, sink, tableBase };
  }

  it('a late older row moves neither base, and a delete removes the row from both', async () => {
    const { coordinatorBase, db, sink, tableBase } = await setup();

    await sink.applyChanges('notes', [{ op: 'upsert', row: note('a', 2, 'new') }]);
    await sink.applyChanges('notes', [{ op: 'upsert', row: note('a', 1, 'old') }]);
    expect(await tableBase()).toEqual([{ id: A, revision: 2 }]);
    expect(coordinatorBase()).toEqual([{ id: A, revision: 2 }]);
    expect((await notes(db))[0]?.title).toBe('new');

    await sink.applyChanges('notes', [{ op: 'delete', key: { id: 'a' } }]);
    expect(await tableBase()).toEqual([]);
    expect(coordinatorBase()).toEqual([]);
  });

  it('a batch the table refuses reaches neither base', async () => {
    const { coordinatorBase, sink, tableBase } = await setup();

    await expect(
      sink.applyChanges('notes', [
        { op: 'upsert', row: note('a', 1, 'a') },
        { op: 'upsert', row: note('b', 0, 'b') },
      ])
    ).rejects.toThrow();
    expect(await tableBase()).toEqual([]);
    expect(coordinatorBase()).toEqual([]);
  });
});
