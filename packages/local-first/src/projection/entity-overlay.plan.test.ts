// The overlay query folds the unsent writes once, however many base rows it reads. Timing would show
// that only on a large store, so this reads the executed plan: an aggregate or a scan of `intents`
// that runs more than once is work repeated for each row. The package never runs ANALYZE, and
// Postgres picks another plan with statistics than without, so both are checked. The filter is the
// one real pages use; without statistics Postgres expects it to keep about one row.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import {
  optimisticEntity,
  type EntityOverlayDescriptor,
  type OverlayIntentsTable,
} from './entity-overlay.js';

const WS = '22222222-2222-4222-8222-222222222222';
const BASE_ROWS = 200;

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
CREATE INDEX intents_entity_id_idx ON intents (entity_id);
CREATE INDEX intents_status_idx ON intents (status);
CREATE TABLE notes (
  id uuid PRIMARY KEY, workspace_id uuid NOT NULL, body text, priority integer NOT NULL,
  revision integer NOT NULL, deleted_at timestamptz
);
CREATE INDEX notes_workspace_idx ON notes (workspace_id);`;

// 20 intents: 12 queued edits, 6 confirmed ones the base has not caught up with, and 2 creates.
const SEED = `INSERT INTO notes (id, workspace_id, body, priority, revision)
  SELECT md5(n::text)::uuid, '${WS}', 'base', n, 1 FROM generate_series(1, ${BASE_ROWS}) AS n;
INSERT INTO intents (entity_id, change, expected_revision, audit_label, status, server_revision, ts)
  SELECT md5(n::text)::uuid, '{"body": "edited"}', 1, 'note.edit',
    CASE WHEN n <= 12 THEN 'queued' ELSE 'confirmed' END, CASE WHEN n > 12 THEN 2 END, n
  FROM generate_series(1, 18) AS n;
INSERT INTO intents (entity_id, change, expected_revision, audit_label, status, ts)
  SELECT md5('create ' || n)::uuid,
    jsonb_build_object('workspace_id', '${WS}', 'body', 'created', 'priority', 0),
    0, 'note.create', 'queued', 100 + n
  FROM generate_series(1, 2) AS n;`;

const notes: EntityOverlayDescriptor<'priority'> = {
  baseTable: 'notes',
  createAuditLabel: 'note.create',
  passthroughTypes: { priority: 'integer' },
  scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' }],
};

interface NoteRow {
  body: string;
  deleted_at: string | null;
  id: string;
  optimistic: boolean;
  priority: number;
  workspace_id: string;
}

interface PlanNode {
  readonly 'Actual Loops': number;
  readonly 'Node Type': string;
  readonly Plans?: ReadonlyArray<PlanNode>;
  readonly 'Relation Name'?: string;
}

const qb = createQueryBuilder<{ intents: OverlayIntentsTable }>();
const page = qb
  .selectFrom(optimisticEntity(qb, notes, ['body'], ['priority']).$castTo<NoteRow>().as('t'))
  .select(['t.id as id', 't.body as body', 't.optimistic as optimistic'])
  .where('t.workspace_id', '=', WS)
  .where('t.deleted_at', 'is', null)
  .orderBy('t.priority')
  .orderBy('t.id')
  .limit(50)
  .compile();

/** Every node of the plan under `node`, itself included. */
function nodesOf(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(nodesOf)];
}

describe('the plan of an overlaid page query', () => {
  let engine: PgliteEngine;
  beforeAll(async () => {
    engine = await openEngine({ dataDir: 'memory://' });
    await engine.exec(DDL);
    await engine.exec(SEED);
  });
  afterAll(() => engine.close());

  async function expectOneFold(): Promise<void> {
    const { rows } = await engine.query<NoteRow>(page.sql, page.parameters);
    expect(rows).toHaveLength(50);
    expect(rows.filter((row) => row.body === 'created')).toHaveLength(2);
    expect(rows.filter((row) => row.body === 'edited' && row.optimistic)).toHaveLength(18);

    const explained = await engine.query<{ 'QUERY PLAN': ReadonlyArray<{ Plan: PlanNode }> }>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${page.sql}`,
      page.parameters
    );
    const nodes = nodesOf(explained.rows[0]!['QUERY PLAN'][0]!.Plan);
    const aggregates = nodes.filter((node) => node['Node Type'] === 'Aggregate');
    const scans = nodes.filter((node) => node['Relation Name'] === 'intents');
    // Both kinds must be in the plan, or the check below passes on nothing.
    expect(aggregates).not.toEqual([]);
    expect(scans).not.toEqual([]);
    expect(
      [...aggregates, ...scans]
        .filter((node) => node['Actual Loops'] > 1)
        .map((node) => `${node['Node Type']} ran ${node['Actual Loops']} times`)
    ).toEqual([]);
  }

  it('folds the intents once, without and then with statistics', async () => {
    const statistics = `SELECT 1 FROM pg_stats WHERE tablename IN ('notes', 'intents')`;
    expect((await engine.query(statistics)).rows).toEqual([]);
    await expectOneFold();

    await engine.exec('ANALYZE;');
    expect((await engine.query(statistics)).rows).not.toEqual([]);
    await expectOneFold();
  });
});
