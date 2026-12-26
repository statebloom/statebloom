// Two entity kinds on one intent log. A create has no base row in its own table or in any other, so
// only its audit label says which table's overlay it belongs to. Each case runs the generated query
// of both overlays against PGlite.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import {
  optimisticEntity,
  type EntityOverlayDescriptor,
  type OverlayIntentsTable,
} from './entity-overlay.js';

const WS = '22222222-2222-4222-8222-222222222222';
const OTHER_WS = '99999999-9999-4999-8999-999999999999';
const NOTE = '11111111-1111-4111-8111-111111111111';
const COMMENT = '33333333-3333-4333-8333-333333333333';

// `priority` is a number on a note and a word on a comment.
const DDL = `CREATE TABLE intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL,
  change jsonb NOT NULL,
  expected_revision integer NOT NULL,
  audit_label text NOT NULL,
  status text NOT NULL,
  server_revision integer,
  ts bigint NOT NULL
);
CREATE TABLE notes (
  id uuid PRIMARY KEY, workspace_id uuid NOT NULL, body text, priority integer,
  revision integer NOT NULL, deleted_at timestamptz
);
CREATE TABLE comments (
  id uuid PRIMARY KEY, workspace_id uuid NOT NULL, body text, priority text,
  revision integer NOT NULL, deleted_at timestamptz
);`;

const notes: EntityOverlayDescriptor<'priority'> = {
  baseTable: 'notes',
  createAuditLabel: 'note.create',
  passthroughTypes: { priority: 'integer' },
  scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' }],
  sharedLog: true,
};
const comments: EntityOverlayDescriptor<'priority'> = {
  ...notes,
  baseTable: 'comments',
  createAuditLabel: 'comment.create',
  passthroughTypes: { priority: 'text' },
};

describe('optimisticEntity on an intent log shared by two tables', () => {
  let engine: PgliteEngine;
  beforeAll(async () => {
    engine = await openEngine({ dataDir: 'memory://' });
    await engine.exec(DDL);
  });
  beforeEach(() => engine.exec('TRUNCATE intents, notes, comments;'));
  afterAll(() => engine.close());

  async function rows(descriptor: EntityOverlayDescriptor<'priority'>, workspace = WS) {
    const query = createQueryBuilder<{ intents: OverlayIntentsTable }>()
      .selectFrom((qb) => optimisticEntity(qb as never, descriptor, ['body'], ['priority']).as('t'))
      .selectAll()
      .compile();
    const result = await engine.query<Record<string, unknown>>(query.sql, query.parameters);
    return result.rows
      .filter((row) => row['workspace_id'] === workspace)
      .map(({ body, id, optimistic, priority }) => ({ body, id, optimistic, priority }));
  }

  interface Write {
    readonly body: string;
    readonly entity: string;
    readonly label: string;
    readonly priority?: number | string;
    readonly revision?: number;
    readonly status?: string;
    readonly ts: number;
    readonly workspace?: string;
  }
  async function store(write: Write): Promise<void> {
    const { body, priority, status = 'queued', workspace = WS } = write;
    await engine.query(
      `INSERT INTO intents (entity_id, change, expected_revision, audit_label, status, server_revision, ts)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7)`,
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
        write.ts,
      ]
    );
  }
  const note = { body: 'a note', entity: NOTE, label: 'note.create', priority: 5 };
  const comment = { body: 'a comment', entity: COMMENT, label: 'comment.create', priority: 'high' };

  it.each(['queued', 'pending', 'confirmed'])(
    'shows a %s create in its own table only, in either order',
    async (status) => {
      for (const [first, second] of [
        [note, comment],
        [comment, note],
      ] as const) {
        await engine.exec('TRUNCATE intents;');
        await store({ ...first, status, ts: 1 });
        await store({ ...second, status, ts: 2 });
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
    await store({ ...comment, ts: 1 });
    await store({
      body: 'edited',
      entity: COMMENT,
      label: 'comment.body.update',
      revision: 1,
      ts: 2,
    });
    expect(await rows(comments)).toMatchObject([{ body: 'edited', id: COMMENT }]);
    expect(await rows(notes)).toEqual([]);
  });

  it('shows one synced row in its own table, and none once it is deleted', async () => {
    await store({ ...comment, status: 'confirmed', ts: 1 });
    await engine.exec(
      `INSERT INTO comments VALUES ('${COMMENT}', '${WS}', 'synced', 'high', 1, NULL);`
    );
    expect(await rows(comments)).toEqual([
      { body: 'synced', id: COMMENT, optimistic: false, priority: 'high' },
    ]);
    expect(await rows(notes)).toEqual([]);

    await engine.exec('TRUNCATE intents, comments;');
    expect(await rows(comments)).toEqual([]);
  });

  it('shows no rejected create in either table', async () => {
    await store({ ...comment, status: 'rejected', ts: 1 });
    expect(await rows(comments)).toEqual([]);
    expect(await rows(notes)).toEqual([]);
  });

  it('keeps the creates of another workspace in that workspace', async () => {
    await store({ ...note, ts: 1, workspace: OTHER_WS });
    await store({ ...comment, ts: 2 });
    expect(await rows(notes)).toEqual([]);
    expect(await rows(notes, OTHER_WS)).toHaveLength(1);
    expect(await rows(comments, OTHER_WS)).toEqual([]);
  });
});
