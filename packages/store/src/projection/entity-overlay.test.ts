// Layered overlay: the SQL overlay applies every overlaying intent in `createdAt` order, as the in-memory
// `project` does, so a `{body}` still in flight (or confirmed but not yet synced) keeps showing
// while a later `{color}` is queued. Each confirmed intent lets go on its own once the base row's
// revision reaches its `server_revision`. The two engines are held to the same answer by
// `findEquivalenceMismatches`.

import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import type { Intent, IntentOp } from '@statebloom/boundaries';
import { createQueryBuilder } from '../client-db.js';
import { openEngine, type PgliteEngine } from '../engine.js';
import { rowKey } from '../id-key.js';
import { createIntent, createLog, project, submit, type IntentLog } from '../intent/machine.js';
import { CREATE_INTENTS_TABLE } from '../intent/table.js';
import { findEquivalenceMismatches } from './equivalence.js';
import { type EntityOverlayDescriptor, optimisticEntity } from './entity-overlay.js';
import type { ProjectionQuery } from './source.js';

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
  passthroughTypes: {} as Record<never, never>,
};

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
  readonly deletes?: true;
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
    name: 'a queued delete hides the row and the edit before it',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [
      { change: { body: 'New' }, status: 'pending' },
      { change: {}, deletes: true, status: 'queued' },
    ],
  },
  {
    name: 'a confirmed delete hides the row it has not reached',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [{ change: {}, deletes: true, serverRevision: 2, status: 'confirmed' }],
  },
  {
    name: 'a confirmed delete lets go of a row that is newer',
    base: { body: 'Back', color: 'gray', revision: 2 },
    intents: [{ change: {}, deletes: true, serverRevision: 2, status: 'confirmed' }],
  },
  {
    name: 'a refused delete leaves the row and the edit before it',
    base: { body: 'Old', color: 'gray', revision: 1 },
    intents: [
      { change: { body: 'New' }, status: 'pending' },
      { change: {}, deletes: true, status: 'rejected' },
    ],
  },
  {
    name: 'insert-as-base: a delete hides the create and its edit',
    intents: [
      { change: CREATED, create: true, serverRevision: 1, status: 'confirmed' },
      { change: { color: 'blue' }, status: 'pending' },
      { change: {}, deletes: true, status: 'queued' },
    ],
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

const opOf = ({ create, deletes }: ScenarioIntent): IntentOp => {
  if (deletes) return 'delete';
  return create === true ? 'create' : 'update';
};

async function fresh(): Promise<PgliteEngine> {
  const engine = await openEngine();
  await engine.exec(CREATE_INTENTS_TABLE);
  await engine.exec(NOTES_DDL);
  return engine;
}

/** Seed one scenario into PGlite: its base row (if any) and one `statebloom_intents` row per intent. */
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
      `INSERT INTO statebloom_intents (id, entity_table, entity_id, op, change, expected_revision, audit_label, status,
         server_revision, created_at, workspace_id)
       VALUES ('${iid(entity * 100 + j)}', 'notes', '${nid(entity)}',
         '${opOf(it)}', '${JSON.stringify(change)}',
         ${it.create === true ? 0 : 1}, '${it.create === true ? 'note.create' : 'note.edit'}',
         '${it.status}', ${it.serverRevision ?? 'NULL'}, ${j + 1}, '${WS}');`
    );
  }
}

async function overlaidRow(engine: PgliteEngine, entity: number): Promise<NoteRow | undefined> {
  const qb = createQueryBuilder<object>();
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
    entityTable: 'notes',
    entityId,
    change: it.change,
    op: opOf(it),
    expectedRevision: it.create === true ? 0 : 1,
    auditLabel: it.create === true ? 'note.create' : 'note.edit',
    status: it.status,
    ...(it.serverRevision === undefined ? {} : { serverRevision: it.serverRevision }),
    createdAt: j + 1,
  }));
  const base = new Map(
    scenario.base === undefined
      ? []
      : [
          [
            rowKey('notes', entityId),
            {
              entityId,
              entityTable: 'notes',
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
        const projected = project(
          logOf(index, SCENARIOS[index]!),
          'notes',
          asEntityId(nid(index + 1))
        );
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
         INSERT INTO statebloom_intents (id, entity_table, entity_id, op, change, expected_revision, audit_label, status, created_at, workspace_id)
         VALUES ('${iid(1)}', 'notes', '${nid(1)}', 'update', '${change}', 1, 'note.edit', 'pending', 1, '${WS}');`
      );
      expect(await overlaidRow(engine, 1)).toMatchObject({
        body: 'Old',
        color: 'gray',
        optimistic: true,
      });
      await engine.exec(
        `INSERT INTO statebloom_intents (id, entity_table, entity_id, op, change, expected_revision, audit_label, status, created_at, workspace_id)
         VALUES ('${iid(2)}', 'notes', '${nid(1)}', 'update', '{"color": "red"}', 1, 'note.edit', 'queued', 2, '${WS}');`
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
      `INSERT INTO statebloom_intents (id, entity_table, entity_id, op, change, expected_revision, audit_label, status, created_at, workspace_id)
       VALUES ('${iid(99)}', 'notes', '${nid(99)}', 'update', '{"priority": 5}', 1, 'note.edit', 'pending', 1, '${WS}');`
    );
    const qb = createQueryBuilder<object>();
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
// create (`op` in both, not the audit label), and the fold order of equal-`createdAt`
// intents. Each case builds the machine's log the way the coordinator does (`createIntent`, then
// `submit`, so a later write to the entity layers on the first instead of superseding it) and feeds
// the same resulting intents (ids, labels, revisions, statuses, createdAt) to the SQL overlay.
describe('differential: create detection and equal-ts order', () => {
  interface RawIntent {
    readonly change: Partial<Note>;
    readonly createdAt: number;
    readonly expectedRevision: number;
    readonly label: string;
    readonly n: number;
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
      intents: [{ n: 1, label: 'note.create', expectedRevision: 0, createdAt: 1, change: CREATED }],
    },
    {
      name: 'create: create label, expected revision 1',
      intents: [{ n: 1, label: 'note.create', expectedRevision: 1, createdAt: 1, change: CREATED }],
    },
    {
      name: 'create: expected revision 0, non-create label',
      intents: [{ n: 1, label: 'note.edit', expectedRevision: 0, createdAt: 1, change: CREATED }],
    },
    {
      name: 'equal createdAt, emit order matches id order',
      base: { body: 'Old', color: 'gray' },
      intents: [
        { n: 1, label: 'note.edit', expectedRevision: 1, createdAt: 5, change: { body: 'First' } },
        { n: 2, label: 'note.edit', expectedRevision: 1, createdAt: 5, change: { body: 'Second' } },
      ],
    },
    {
      name: 'equal createdAt, emit order opposite to id order',
      base: { body: 'Old', color: 'gray' },
      intents: [
        { n: 2, label: 'note.edit', expectedRevision: 1, createdAt: 5, change: { body: 'First' } },
        { n: 1, label: 'note.edit', expectedRevision: 1, createdAt: 5, change: { body: 'Second' } },
      ],
    },
  ];

  function machineLog(entity: number, c: Case): IntentLog<Note> {
    const entityId = asEntityId(nid(entity));
    let log = createLog<Note>(
      c.base === undefined ? {} : { notes: { [entityId]: { value: c.base, revision: 1 } } }
    );
    for (const it of c.intents) {
      const id = asIntentId(iid(entity * 100 + it.n));
      log = createIntent(log, {
        id,
        entityTable: 'notes',
        entityId,
        change: it.change,
        op: it.expectedRevision === 0 ? 'create' : 'update',
        expectedRevision: it.expectedRevision,
        auditLabel: it.label,
        createdAt: it.createdAt,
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
        `INSERT INTO statebloom_intents (id, entity_table, entity_id, op, change, expected_revision, audit_label, status, created_at, workspace_id)
         VALUES ('${it.id}', 'notes', '${it.entityId}', '${it.op}',
           '${JSON.stringify({ workspace_id: WS, ...it.change })}', ${it.expectedRevision},
           '${it.auditLabel}', '${it.status}', ${it.createdAt}, '${WS}');`
      );
    }
    const row = await overlaidRow(engine, entity);
    return row === undefined
      ? undefined
      : { body: row.body, color: row.color, optimistic: row.optimistic };
  }

  function machineRow(entity: number, log: IntentLog<Note>) {
    const projected = project(log, 'notes', asEntityId(nid(entity)));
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
});
