// Two entity kinds on one intent log. A create has no base row in its own table or in any other, so
// only its `entity_table` says which table's overlay it belongs to. Each case runs the generated
// query of both overlays against PGlite.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { CREATE_INTENTS_TABLE } from '../intent/table.js';
import { optimisticEntity, type EntityOverlayDefinition } from './entity-overlay.js';

const WS = '22222222-2222-4222-8222-222222222222';
const OTHER_WS = '99999999-9999-4999-8999-999999999999';
const NOTE = '11111111-1111-4111-8111-111111111111';
const COMMENT = '33333333-3333-4333-8333-333333333333';

// `priority` is a number on a note and a word on a comment.
const DDL = `CREATE TABLE notes (
  id uuid PRIMARY KEY, workspace_id uuid NOT NULL, body text, priority integer,
  revision integer NOT NULL, deleted_at timestamptz
);
CREATE TABLE comments (
  id uuid PRIMARY KEY, workspace_id uuid NOT NULL, body text, priority text,
  revision integer NOT NULL, deleted_at timestamptz
);
CREATE TABLE lists (
  id integer PRIMARY KEY, workspace_id uuid NOT NULL, body text, priority integer,
  revision integer NOT NULL, deleted_at timestamptz
);
CREATE TABLE cards (LIKE lists INCLUDING ALL);`;

const notes: EntityOverlayDefinition<'priority'> = {
  baseTable: 'notes',
  passthroughTypes: { priority: 'integer' },
  scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' }],
};
const comments: EntityOverlayDefinition<'priority'> = {
  ...notes,
  baseTable: 'comments',
  passthroughTypes: { priority: 'text' },
};

describe('optimisticEntity on an intent log shared by two tables', () => {
  let engine: PgliteEngine;
  beforeAll(async () => {
    engine = await openEngine();
    await engine.exec(CREATE_INTENTS_TABLE);
    await engine.exec(DDL);
  });
  beforeEach(() => engine.exec('TRUNCATE statebloom_intents, notes, comments, lists, cards;'));
  afterAll(() => engine.close());

  async function rows(definition: EntityOverlayDefinition<'priority'>, workspace = WS) {
    const query = createQueryBuilder<object>()
      .selectFrom((qb) => optimisticEntity(qb as never, definition, ['body'], ['priority']).as('t'))
      .selectAll()
      .compile();
    const result = await engine.query<Record<string, unknown>>(query.sql, query.parameters);
    return result.rows
      .filter((row) => row['workspace_id'] === workspace)
      .map(({ body, id, optimistic, priority }) => ({ body, id, optimistic, priority }));
  }

  interface Write {
    readonly body: string;
    readonly createdAt: number;
    readonly entity: string;
    readonly label: string;
    readonly priority?: number | string;
    readonly revision?: number;
    readonly status?: string;
    readonly table: string;
    readonly workspace?: string;
  }
  async function store(write: Write): Promise<void> {
    const { body, priority, status = 'queued', workspace = WS } = write;
    await engine.query(
      `INSERT INTO statebloom_intents (id, entity_id, op, change, expected_revision, audit_label, status, server_revision, created_at, entity_table, workspace_id)
       VALUES (gen_random_uuid(), $1, $10, $2::jsonb, $3, $4, $5, $6, $7, $8, $9)`,
      [
        write.entity,
        JSON.stringify({
          body,
          workspace_id: workspace,
          ...(priority !== undefined && { priority }),
        }),
        write.revision ?? 0,
        write.label,
        status,
        status === 'confirmed' ? 1 : null,
        write.createdAt,
        write.table,
        workspace,
        (write.revision ?? 0) === 0 ? 'create' : 'update',
      ]
    );
  }
  const note = { body: 'a note', entity: NOTE, label: 'note.create', priority: 5, table: 'notes' };
  const comment = {
    body: 'a comment',
    entity: COMMENT,
    label: 'comment.create',
    priority: 'high',
    table: 'comments',
  };

  it.each(['queued', 'pending', 'confirmed'])(
    'shows a %s create in its own table only, in either order',
    async (status) => {
      for (const [first, second] of [
        [note, comment],
        [comment, note],
      ] as const) {
        await engine.exec('TRUNCATE statebloom_intents;');
        await store({ ...first, status, createdAt: 1 });
        await store({ ...second, status, createdAt: 2 });
        expect(await rows(notes)).toEqual([
          { body: 'a note', id: NOTE, optimistic: true, priority: 5 },
        ]);
        expect(await rows(comments)).toEqual([
          { body: 'a comment', id: COMMENT, optimistic: true, priority: 'high' },
        ]);
      }
    }
  );

  it('shows an edit made behind the create, whatever its label', async () => {
    await store({ ...comment, createdAt: 1 });
    await store({
      body: 'edited',
      entity: COMMENT,
      label: 'comment.body.update',
      revision: 1,
      table: 'comments',
      createdAt: 2,
    });
    expect(await rows(comments)).toMatchObject([{ body: 'edited', id: COMMENT }]);
    expect(await rows(notes)).toEqual([]);
  });

  it('shows one synced row in its own table, and none once it is deleted', async () => {
    await store({ ...comment, status: 'confirmed', createdAt: 1 });
    await engine.exec(
      `INSERT INTO comments VALUES ('${COMMENT}', '${WS}', 'synced', 'high', 1, NULL);`
    );
    expect(await rows(comments)).toEqual([
      { body: 'synced', id: COMMENT, optimistic: false, priority: 'high' },
    ]);
    expect(await rows(notes)).toEqual([]);

    await engine.exec('TRUNCATE statebloom_intents, comments;');
    expect(await rows(comments)).toEqual([]);
  });

  it('keeps the writes of two tables apart when their integer ids are equal', async () => {
    const lists: EntityOverlayDefinition<'priority'> = { ...notes, baseTable: 'lists' };
    const cards: EntityOverlayDefinition<'priority'> = { ...notes, baseTable: 'cards' };
    await engine.exec(`INSERT INTO lists VALUES (8, '${WS}', 'list 8', 1, 1, NULL);`);
    // A create of card 8 and an edit of list 8, under one label.
    await store({ body: 'card 8', entity: '8', label: 'item.save', table: 'cards', createdAt: 1 });
    await store({
      body: 'list 8, edited',
      entity: '8',
      label: 'item.save',
      revision: 1,
      table: 'lists',
      createdAt: 2,
    });
    expect(await rows(lists)).toEqual([
      { body: 'list 8, edited', id: 8, optimistic: true, priority: 1 },
    ]);
    expect(await rows(cards)).toEqual([
      { body: 'card 8', id: 8, optimistic: true, priority: null },
    ]);
  });

  it('shows no rejected create in either table', async () => {
    await store({ ...comment, status: 'rejected', createdAt: 1 });
    expect(await rows(comments)).toEqual([]);
    expect(await rows(notes)).toEqual([]);
  });

  it('keeps the creates of another workspace in that workspace', async () => {
    await store({ ...note, createdAt: 1, workspace: OTHER_WS });
    await store({ ...comment, createdAt: 2 });
    expect(await rows(notes)).toEqual([]);
    expect(await rows(notes, OTHER_WS)).toHaveLength(1);
    expect(await rows(comments, OTHER_WS)).toEqual([]);
  });
});
