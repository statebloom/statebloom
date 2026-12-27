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
import { createBaseTableSink } from './base-table-sink.js';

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
  engine = await openEngine({ dataDir: 'memory://' });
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

describe('createBaseTableSink under createSyncBackSink', () => {
  const A = asEntityId('a');

  async function setup() {
    const db = await store();
    const persistence: IntentPersistence<Note> = {
      insert: async () => {},
      update: async () => {},
      remove: async () => {},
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
      [...coordinator.snapshot().base].map(([id, row]) => ({ id, revision: row.revision }));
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
