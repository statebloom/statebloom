// Layered overlay: the SQL overlay applies every overlaying intent in `ts` order, as the in-memory
// `project` does, so a `{body}` still in flight (or confirmed but not yet synced) keeps showing
// while a later `{color}` is queued. Each confirmed intent lets go on its own once the base row's
// revision reaches its `server_revision`. The two engines are held to the same answer by
// `findEquivalenceMismatches`. The `intents` DDL is the client schema's, kept local: the
// kernel is app-agnostic and must not import application code.

import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { createIntent, createLog, project, submit, type IntentLog } from '../intent/machine.js';
import { loadIntents } from '../intent/store.js';
import { findEquivalenceMismatches } from './equivalence.js';
import {
  type EntityOverlayDescriptor,
  type OverlayIntentsTable,
  optimisticEntity,
} from './entity-overlay.js';
import type { ProjectionQuery } from './source.js';

const INTENTS_DDL = `CREATE TABLE intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  change jsonb NOT NULL,
  expected_revision integer NOT NULL,
  audit_label text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'pending', 'confirmed', 'rejected', 'superseded', 'abandoned')),
  server_revision integer,
  conflict_snapshot jsonb,
  ts bigint NOT NULL
);`;

const NOTES_DDL = `CREATE TABLE notes (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  body text,
  color text,
  priority integer,
  revision integer NOT NULL DEFAULT 0,
  deleted_at timestamptz
);`;

const WS = '22222222-2222-4222-8222-222222222222';
const nid = (n: number): string => `${`${n}`.padStart(8, '0')}-1111-4111-8111-111111111111`;
const iid = (n: number): string => `${`${n}`.padStart(8, '0')}-2222-4222-8222-222222222222`;

const noteOverlay: EntityOverlayDescriptor<never> = {
  baseTable: 'notes',
  scopeColumns: [{ name: 'workspace_id', pgType: 'uuid' }],
  createAuditLabel: 'note.create',
  passthroughTypes: {} as Record<never, never>,
};

interface OverlayTestDB {
  intents: OverlayIntentsTable;
}

interface Note {
  body: string | null;
  color: string | null;
}

interface NoteRow extends Note {
  id: string;
  optimistic: boolean;
}

type Status = 'queued' | 'pending' | 'confirmed' | 'rejected' | 'superseded' | 'abandoned';

interface ScenarioIntent {
  readonly change: Partial<Note>;
  /** A base-less insert (`note.create`, expected revision 0). */
  readonly create?: boolean;
  readonly serverRevision?: number;
  readonly status: Status;
}

interface Scenario {
  readonly base?: { readonly body: string; readonly color: string; readonly revision: number };
  readonly intents: ReadonlyArray<ScenarioIntent>;
  readonly name: string;
}

const CREATED = { body: 'Created', color: 'green' } as const;

const SCENARIOS: ReadonlyArray<Scenario> = [
  {
    name: 'pending body, later queued color',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [
      { change: { body: 'New' }, status: 'pending' },
      { change: { color: 'red' }, status: 'queued' },
    ],
  },
  {
    name: 'confirmed body not yet synced, later queued color',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [
      { change: { body: 'New' }, status: 'confirmed', serverRevision: 2 },
      { change: { color: 'red' }, status: 'queued' },
    ],
  },
  {
    name: 'confirmed body already synced stops overlaying; queued color still does',
    base: { body: 'Synced', color: 'gray', revision: 2 },
    intents: [
      { change: { body: 'New' }, status: 'confirmed', serverRevision: 2 },
      { change: { color: 'red' }, status: 'queued' },
    ],
  },
  {
    name: 'each confirmed intent lets go on its own revision',
    base: { body: 'Synced', color: 'gray', revision: 2 },
    intents: [
      { change: { body: 'New' }, status: 'confirmed', serverRevision: 2 },
      { change: { color: 'red' }, status: 'confirmed', serverRevision: 3 },
    ],
  },
  {
    name: 'the newest write to a shared field wins',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [
      { change: { body: 'A', color: 'x' }, status: 'pending' },
      { change: { body: 'B' }, status: 'queued' },
    ],
  },
  {
    name: 'rejected, superseded and abandoned never overlay',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [
      { change: { body: 'R' }, status: 'rejected' },
      { change: { color: 'S' }, status: 'superseded' },
      { change: { body: 'A' }, status: 'abandoned' },
    ],
  },
  {
    name: 'an empty change still flags the row optimistic',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [{ change: {}, status: 'pending' }],
  },
  {
    name: 'insert-as-base: create plus two edits to different fields',
    intents: [
      { change: CREATED, create: true, status: 'pending' },
      { change: { color: 'blue' }, status: 'queued' },
      { change: { body: 'Edited' }, status: 'queued' },
    ],
  },
  {
    name: 'insert-as-base: confirmed create and edit stay until the entity syncs',
    intents: [
      { change: CREATED, create: true, serverRevision: 1, status: 'confirmed' },
      { change: { body: 'Edited' }, serverRevision: 2, status: 'confirmed' },
      { change: { color: 'blue' }, status: 'pending' },
    ],
  },
  {
    name: 'insert-as-base: a refused create leaves nothing',
    intents: [{ change: CREATED, create: true, status: 'rejected' }],
  },
  {
    name: 'a pending clear-to-null shows null over the base value',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [{ change: { color: null }, status: 'pending' }],
  },
  {
    name: 'a later write re-sets a field an earlier intent cleared',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [
      { change: { color: null }, status: 'pending' },
      { change: { color: 'red' }, status: 'queued' },
    ],
  },
  {
    name: 'insert-as-base: an edit clears a field the create set',
    intents: [
      { change: CREATED, create: true, status: 'pending' },
      { change: { color: null }, status: 'queued' },
    ],
  },
  {
    name: 'a confirmed write without a server revision does not overlay a base row',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [{ change: { body: 'New' }, status: 'confirmed' }],
  },
  {
    name: 'a confirmed write without a server revision leaves a later queued one showing',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [
      { change: { body: 'New' }, status: 'confirmed' },
      { change: { color: 'red' }, status: 'queued' },
    ],
  },
];

async function fresh(): Promise<PgliteEngine> {
  const engine = await openEngine({ dataDir: 'memory://' });
  await engine.exec(INTENTS_DDL);
  await engine.exec(NOTES_DDL);
  return engine;
}

/** Seed one scenario into PGlite: its base row (if any) and one `intents` row per intent. */
async function seed(engine: PgliteEngine, index: number, scenario: Scenario): Promise<void> {
  const entity = index + 1;
  if (scenario.base !== undefined) {
    const { body, color, revision } = scenario.base;
    await engine.exec(
      `INSERT INTO notes (id, workspace_id, body, color, revision)
       VALUES ('${nid(entity)}', '${WS}', '${body}', '${color}', ${revision});`
    );
  }
  for (const [j, it] of scenario.intents.entries()) {
    const change = it.create === true ? { workspace_id: WS, ...it.change } : it.change;
    await engine.exec(
      `INSERT INTO intents (id, entity_id, change, expected_revision, audit_label, status,
         server_revision, ts, workspace_id)
       VALUES ('${iid(entity * 100 + j)}', '${nid(entity)}', '${JSON.stringify(change)}',
         ${it.create === true ? 0 : 1}, '${it.create === true ? 'note.create' : 'note.edit'}',
         '${it.status}', ${it.serverRevision ?? 'NULL'}, ${j + 1}, '${WS}');`
    );
  }
}

async function overlaidRow(engine: PgliteEngine, entity: number): Promise<NoteRow | undefined> {
  const qb = createQueryBuilder<OverlayTestDB>();
  const sub = optimisticEntity(qb, noteOverlay, ['body', 'color']).$castTo<NoteRow>();
  const compiled = qb
    .selectFrom(sub.as('t'))
    .where('t.id', '=', nid(entity))
    .select(['t.id as id', 't.body as body', 't.color as color', 't.optimistic as optimistic'])
    .compile();
  const { rows } = await engine.query<NoteRow>(compiled.sql, compiled.parameters);
  return rows[0];
}

/** The same scenario as an in-memory `IntentLog`, for the machine's `project`. */
function logOf(index: number, scenario: Scenario): IntentLog<Note> {
  const entityId = asEntityId(nid(index + 1));
  const intents: Array<Intent<Partial<Note>>> = scenario.intents.map((it, j) => ({
    id: asIntentId(iid((index + 1) * 100 + j)),
    entityId,
    change: it.change,
    expectedRevision: it.create === true ? 0 : 1,
    auditLabel: it.create === true ? 'note.create' : 'note.edit',
    status: it.status,
    ...(it.serverRevision === undefined ? {} : { serverRevision: it.serverRevision }),
    ts: j + 1,
  }));
  const base = new Map(
    scenario.base === undefined
      ? []
      : [
          [
            entityId,
            {
              value: { body: scenario.base.body, color: scenario.base.color },
              revision: scenario.base.revision,
            },
          ] as const,
        ]
  );
  return { base, intents, conflicts: [], rejects: [] };
}

const resultOf = (rows: ReadonlyArray<Record<string, unknown>>) => ({
  rows,
  count: rows.length,
  start: 0,
});

describe('layered overlay', () => {
  it('shows a pending field and a later queued field together', async () => {
    const engine = await fresh();
    await seed(engine, 0, SCENARIOS[0]!);
    expect(await overlaidRow(engine, 1)).toMatchObject({
      body: 'New',
      color: 'red',
      optimistic: true,
    });
    await engine.close();
  });

  it('keeps a confirmed field overlaying until the base reaches its server_revision', async () => {
    const engine = await fresh();
    await seed(engine, 1, SCENARIOS[1]!);
    await seed(engine, 2, SCENARIOS[2]!);
    await seed(engine, 3, SCENARIOS[3]!);
    expect(await overlaidRow(engine, 2)).toMatchObject({ body: 'New', color: 'red' });
    // Base already at the body write's revision: the body comes from base, the color still overlays.
    expect(await overlaidRow(engine, 3)).toMatchObject({ body: 'Synced', color: 'red' });
    // Each confirmed intent lets go on its own revision: only the later one (rev 3) overlays.
    expect(await overlaidRow(engine, 4)).toMatchObject({
      body: 'Synced',
      color: 'red',
      optimistic: true,
    });
    await engine.close();
  });

  it('a synthesized insert row layers every later edit over the insert', async () => {
    const engine = await fresh();
    await seed(engine, 7, SCENARIOS[7]!);
    expect(await overlaidRow(engine, 8)).toMatchObject({
      body: 'Edited',
      color: 'blue',
      optimistic: true,
    });
    await engine.close();
  });

  it('the machine projection and the SQL overlay are equivalent for every scenario', async () => {
    const engine = await fresh();
    for (const [index, scenario] of SCENARIOS.entries()) await seed(engine, index, scenario);

    const desktop: ProjectionQuery<number, Record<string, unknown>> = {
      query: async (index) => {
        const row = await overlaidRow(engine, index + 1);
        return resultOf(
          row === undefined
            ? []
            : [{ body: row.body, color: row.color, optimistic: row.optimistic }]
        );
      },
    };
    const shape: ProjectionQuery<number, Record<string, unknown>> = {
      query: async (index) => {
        const projected = project(logOf(index, SCENARIOS[index]!), asEntityId(nid(index + 1)));
        return resultOf(
          projected === undefined
            ? []
            : [
                {
                  body: projected.value.body ?? null,
                  color: projected.value.color ?? null,
                  optimistic: projected.optimistic,
                },
              ]
        );
      },
    };

    const mismatches = await findEquivalenceMismatches(
      desktop,
      shape,
      SCENARIOS.map((_, index) => index)
    );
    expect(
      mismatches.map((m) => ({
        scenario: SCENARIOS[m.params]?.name,
        sql: m.desktop.rows,
        machine: m.shape.rows,
      }))
    ).toEqual([]);
    await engine.close();
  });
});

describe('overlay of a hard-deleted base row', () => {
  it('drops a row that only has edits left', async () => {
    const engine = await fresh();
    await seed(engine, 0, SCENARIOS[0]!);
    expect(await overlaidRow(engine, 1)).toMatchObject({ body: 'New', optimistic: true });
    await engine.exec(`DELETE FROM notes WHERE id = '${nid(1)}';`);
    expect(await overlaidRow(engine, 1)).toBeUndefined();
    await engine.close();
  });

  it('shows a create still in the log again, with the edits the base row had caught up with', async () => {
    const engine = await fresh();
    await seed(engine, 0, {
      name: 'synced create and edit',
      base: { body: 'Synced', color: 'gray', revision: 2 },
      intents: [
        { change: CREATED, create: true, serverRevision: 1, status: 'confirmed' },
        { change: { body: 'Edited' }, serverRevision: 2, status: 'confirmed' },
      ],
    });
    expect(await overlaidRow(engine, 1)).toMatchObject({
      body: 'Synced',
      color: 'gray',
      optimistic: false,
    });
    await engine.exec(`DELETE FROM notes WHERE id = '${nid(1)}';`);
    expect(await overlaidRow(engine, 1)).toMatchObject({
      body: 'Edited',
      color: 'green',
      optimistic: true,
    });
    await engine.close();
  });
});

describe('overlay of a change that is not an object', () => {
  it.each(['[{"body": "x"}]', '"body"', '3', 'null'])(
    'a change of %s flags the row and sets no column',
    async (change) => {
      const engine = await fresh();
      await engine.exec(
        `INSERT INTO notes (id, workspace_id, body, color, revision)
         VALUES ('${nid(1)}', '${WS}', 'Old', 'gray', 1);
         INSERT INTO intents (id, entity_id, change, expected_revision, audit_label, status, ts, workspace_id)
         VALUES ('${iid(1)}', '${nid(1)}', '${change}', 1, 'note.edit', 'pending', 1, '${WS}');`
      );
      expect(await overlaidRow(engine, 1)).toMatchObject({
        body: 'Old',
        color: 'gray',
        optimistic: true,
      });
      await engine.exec(
        `INSERT INTO intents (id, entity_id, change, expected_revision, audit_label, status, ts, workspace_id)
         VALUES ('${iid(2)}', '${nid(1)}', '{"color": "red"}', 1, 'note.edit', 'queued', 2, '${WS}');`
      );
      expect(await overlaidRow(engine, 1)).toMatchObject({
        body: 'Old',
        color: 'red',
        optimistic: true,
      });
      await engine.close();
    }
  );
});

describe('overlay null and non-text columns', () => {
  it('a pending {color: null} over base gray projects null with optimistic = true', async () => {
    const engine = await fresh();
    const index = SCENARIOS.findIndex((it) => it.name.startsWith('a pending clear-to-null'));
    await seed(engine, index, SCENARIOS[index]!);
    expect(await overlaidRow(engine, index + 1)).toMatchObject({ color: null, optimistic: true });
    await engine.close();
  });

  //: the clear-to-null scenarios in SCENARIOS are covered by the machine/SQL
  // equivalence test above ('the machine projection and the SQL overlay are equivalent').

  it('an integer overlay column queries and projects the optimistic value', async () => {
    const engine = await fresh();
    await engine.exec(
      `INSERT INTO notes (id, workspace_id, body, priority, revision)
       VALUES ('${nid(99)}', '${WS}', 'Old', 3, 1);`
    );
    await engine.exec(
      `INSERT INTO intents (id, entity_id, change, expected_revision, audit_label, status, ts, workspace_id)
       VALUES ('${iid(99)}', '${nid(99)}', '{"priority": 5}', 1, 'note.edit', 'pending', 1, '${WS}');`
    );
    const qb = createQueryBuilder<OverlayTestDB>();
    const compiled = qb
      .selectFrom(optimisticEntity(qb, noteOverlay, ['body', 'priority']).as('t'))
      .selectAll()
      .compile();
    const { rows } = await engine.query<{ priority: unknown }>(compiled.sql, compiled.parameters);
    expect(String(rows[0]?.priority)).toBe('5');
    await engine.close();
  });
});

// The SQL overlay and the machine `project` must decide two things the same way: what counts as a
// create (`expected_revision = 0` in both, not the audit label), and the fold order of equal-`ts`
// intents. Each case builds the machine's log the way the coordinator does (`createIntent`, then
// `submit`, so a later write to the entity layers on the first instead of superseding it) and feeds
// the same resulting intents (ids, labels, revisions, statuses, ts) to the SQL overlay.
describe('differential: create detection and equal-ts order', () => {
  interface RawIntent {
    readonly change: Partial<Note>;
    readonly expectedRevision: number;
    readonly label: string;
    readonly n: number;
    readonly ts: number;
  }
  interface Case {
    readonly base?: { readonly body: string; readonly color: string };
    /** In emit order. */
    readonly intents: ReadonlyArray<RawIntent>;
    readonly name: string;
  }
  const CASES: ReadonlyArray<Case> = [
    {
      name: 'create: label and revision agree',
      intents: [{ n: 1, label: 'note.create', expectedRevision: 0, ts: 1, change: CREATED }],
    },
    {
      name: 'create: create label, expected revision 1',
      intents: [{ n: 1, label: 'note.create', expectedRevision: 1, ts: 1, change: CREATED }],
    },
    {
      name: 'create: expected revision 0, non-create label',
      intents: [{ n: 1, label: 'note.edit', expectedRevision: 0, ts: 1, change: CREATED }],
    },
    {
      name: 'equal ts, emit order matches id order',
      base: { body: 'Old', color: 'gray' },
      intents: [
        { n: 1, label: 'note.edit', expectedRevision: 1, ts: 5, change: { body: 'First' } },
        { n: 2, label: 'note.edit', expectedRevision: 1, ts: 5, change: { body: 'Second' } },
      ],
    },
    {
      name: 'equal ts, emit order opposite to id order',
      base: { body: 'Old', color: 'gray' },
      intents: [
        { n: 2, label: 'note.edit', expectedRevision: 1, ts: 5, change: { body: 'First' } },
        { n: 1, label: 'note.edit', expectedRevision: 1, ts: 5, change: { body: 'Second' } },
      ],
    },
  ];

  function machineLog(entity: number, c: Case): IntentLog<Note> {
    const entityId = asEntityId(nid(entity));
    let log = createLog<Note>(
      c.base === undefined ? {} : { [entityId]: { value: c.base, revision: 1 } }
    );
    for (const it of c.intents) {
      const id = asIntentId(iid(entity * 100 + it.n));
      log = createIntent(log, {
        id,
        entityId,
        change: it.change,
        expectedRevision: it.expectedRevision,
        auditLabel: it.label,
        ts: it.ts,
      });
      log = submit(log, id);
    }
    return log;
  }

  async function sqlRow(engine: PgliteEngine, entity: number, c: Case, log: IntentLog<Note>) {
    if (c.base !== undefined) {
      await engine.exec(
        `INSERT INTO notes (id, workspace_id, body, color, revision)
         VALUES ('${nid(entity)}', '${WS}', '${c.base.body}', '${c.base.color}', 1);`
      );
    }
    for (const it of log.intents) {
      await engine.exec(
        `INSERT INTO intents (id, entity_id, change, expected_revision, audit_label, status, ts, workspace_id)
         VALUES ('${it.id}', '${it.entityId}',
           '${JSON.stringify({ workspace_id: WS, ...it.change })}', ${it.expectedRevision},
           '${it.auditLabel}', '${it.status}', ${it.ts}, '${WS}');`
      );
    }
    const row = await overlaidRow(engine, entity);
    return row === undefined
      ? undefined
      : { body: row.body, color: row.color, optimistic: row.optimistic };
  }

  function machineRow(entity: number, log: IntentLog<Note>) {
    const projected = project(log, asEntityId(nid(entity)));
    return projected === undefined
      ? undefined
      : {
          body: projected.value.body ?? null,
          color: projected.value.color ?? null,
          optimistic: projected.optimistic,
        };
  }

  for (const [index, c] of CASES.entries()) {
    it(`${c.name}: the SQL overlay and the machine project agree`, async () => {
      const log = machineLog(index + 1, c);
      const engine = await fresh();
      const sql = await sqlRow(engine, index + 1, c, log);
      await engine.close();
      expect(sql).toEqual(machineRow(index + 1, log));
    });
  }

  // Rows persisted with equal `ts` (which `createIntent` does not produce): two creates and an edit
  // of one base-less note, all at ts 5, ids against emit order. A reload replays them in the
  // store's log order (ts, creates first, id); the SQL overlay must fold them in that same order,
  // and branch B must pick the create the machine stands in for the base (the last one replayed).
  it('equal-ts rows from before the bump fold in the order a reload replays them', async () => {
    const entity = 60;
    const OTHER_WS = '33333333-3333-4333-8333-333333333333';
    const rows = [
      {
        n: 3,
        rev: 0,
        label: 'note.create',
        change: { workspace_id: WS, body: 'C3', color: 'blue' },
      },
      { n: 1, rev: 1, label: 'note.edit', change: { body: 'E1' } },
      {
        n: 2,
        rev: 0,
        label: 'note.create',
        change: { workspace_id: OTHER_WS, body: 'C2', color: 'red' },
      },
    ];
    const engine = await fresh();
    for (const r of rows) {
      await engine.exec(
        `INSERT INTO intents (id, entity_id, change, expected_revision, audit_label, status, ts, workspace_id)
         VALUES ('${iid(entity * 100 + r.n)}', '${nid(entity)}', '${JSON.stringify(r.change)}',
           ${r.rev}, '${r.label}', 'queued', 5, '${WS}');`
      );
    }
    const intents = await loadIntents<Note & { workspace_id: string }>(engine, WS as never);
    const projected = project(
      { base: new Map(), intents, conflicts: [], rejects: [] },
      asEntityId(nid(entity))
    );
    const qb = createQueryBuilder<OverlayTestDB>();
    const compiled = qb
      .selectFrom(optimisticEntity(qb, noteOverlay, ['body', 'color']).as('t'))
      .where('t.id', '=', nid(entity))
      .selectAll()
      .compile();
    const { rows: sql } = await engine.query<Record<string, unknown>>(
      compiled.sql,
      compiled.parameters
    );
    await engine.close();
    expect(projected?.value).toMatchObject({ body: 'E1', color: 'blue', workspace_id: WS });
    expect(sql).toEqual([
      expect.objectContaining({ body: 'E1', color: 'blue', workspace_id: WS, optimistic: true }),
    ]);
  });

  // The cases above reach the machine through `createIntent`, which never lets two intents share a
  // `ts`, so on that path equal-`ts` inputs do not exist. Persisted rows can still tie, and the
  // machine meets them only through a reload. This feeds one `intents` table to both engines (the
  // SQL overlay directly, the machine's `project` over `loadIntents`): every mix of three rows at
  // one `ts`, each a create or an edit by revision under either label, in every id order, with and
  // without a base row. Creates write the color, edits only the body, so a wrong fold order shows
  // in `body` and a wrong create pick in `color`.
  it('every equal-ts mix of labels and revisions in any id order: SQL and machine agree', async () => {
    const KINDS = [
      { label: 'note.create', rev: 0 },
      { label: 'note.edit', rev: 0 },
      { label: 'note.create', rev: 1 },
      { label: 'note.edit', rev: 1 },
    ] as const;
    const ID_ORDERS = [
      [1, 2, 3],
      [1, 3, 2],
      [2, 1, 3],
      [2, 3, 1],
      [3, 1, 2],
      [3, 2, 1],
    ] as const;
    const BASE = { body: 'Old', color: 'gray' } as const;
    const scenarios = [false, true].flatMap((withBase) =>
      KINDS.flatMap((a) =>
        KINDS.flatMap((b) =>
          KINDS.flatMap((c) =>
            ID_ORDERS.map((ids) => ({
              withBase,
              rows: [
                { ...a, n: ids[0] },
                { ...b, n: ids[1] },
                { ...c, n: ids[2] },
              ],
            }))
          )
        )
      )
    );
    const statements = scenarios.flatMap((s, index) => {
      const entity = 1000 + index;
      const base = s.withBase
        ? [
            `INSERT INTO notes (id, workspace_id, body, color, revision)
             VALUES ('${nid(entity)}', '${WS}', '${BASE.body}', '${BASE.color}', 1);`,
          ]
        : [];
      const intents = s.rows.map((row, k) => {
        const body = `${row.label}@${row.rev}#${k}`;
        const change = row.rev === 0 ? { workspace_id: WS, body, color: `color#${k}` } : { body };
        return `INSERT INTO intents (id, entity_id, change, expected_revision, audit_label, status, ts, workspace_id)
          VALUES ('${iid(entity * 10 + row.n)}', '${nid(entity)}', '${JSON.stringify(change)}',
            ${row.rev}, '${row.label}', 'queued', 5, '${WS}');`;
      });
      return [...base, ...intents];
    });
    const engine = await fresh();
    await engine.exec(statements.join('\n'));

    const qb = createQueryBuilder<OverlayTestDB>();
    const compiled = qb
      .selectFrom(optimisticEntity(qb, noteOverlay, ['body', 'color']).$castTo<NoteRow>().as('t'))
      .select(['t.id as id', 't.body as body', 't.color as color', 't.optimistic as optimistic'])
      .compile();
    const { rows } = await engine.query<NoteRow>(compiled.sql, compiled.parameters);
    const sqlById = new Map(rows.map((r) => [r.id, r]));
    const intents = await loadIntents<Note & { workspace_id: string }>(engine, WS as never);
    await engine.close();

    const log: IntentLog<Note & { workspace_id: string }> = {
      base: new Map(
        scenarios.flatMap((s, index) =>
          s.withBase
            ? [
                [
                  asEntityId(nid(1000 + index)),
                  { value: { ...BASE, workspace_id: WS }, revision: 1 },
                ] as const,
              ]
            : []
        )
      ),
      intents,
      conflicts: [],
      rejects: [],
    };
    const mismatches = scenarios.flatMap((s, index) => {
      const id = nid(1000 + index);
      const row = sqlById.get(id);
      const sql =
        row === undefined
          ? undefined
          : { body: row.body, color: row.color, optimistic: row.optimistic };
      const projected = project(log, asEntityId(id));
      const machine =
        projected === undefined
          ? undefined
          : {
              body: projected.value.body ?? null,
              color: projected.value.color ?? null,
              optimistic: projected.optimistic,
            };
      return JSON.stringify(sql) === JSON.stringify(machine) ? [] : [{ scenario: s, sql, machine }];
    });
    expect(scenarios).toHaveLength(2 * 4 ** 3 * 6);
    expect(mismatches).toEqual([]);
  });
});
