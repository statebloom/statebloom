// The default store core with a sync batch and other requests at once: what waits for what, what a large
// batch costs, and that the order the lanes choose leaves the store as the order of arrival would.
import { PGlite } from '@electric-sql/pglite';
import fc from 'fast-check';
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openEngine, type PgliteEngine } from './engine.js';
import { bootCoordinator, createSyncBackSinks } from './intent/bindings.js';
import type { ServerResult } from './intent/machine.js';
import { createLeader } from './multitab/leader.js';
import type { ProjectionDefinition } from './projection/registry.js';
import type { StoreEvent } from './protocol.js';
import { evictProject } from './revoke.js';
import { bootSchema } from './schema-loader.js';
import { createStoreCore } from './store-core.js';
import { createBaseTableSink, SYNC_CHUNK_ROWS } from './sync/base-table-sink.js';
import type { RowChange } from './sync/sync-source.js';

const WS = asWorkspaceId('workspace-1');
const SCHEMA = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  project_id text NOT NULL,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);
`,
  version: 1,
};
const COLUMNS = ['workspace_id', 'project_id', 'title'];

interface Note {
  project_id: string;
  title: string;
  workspace_id: string;
}

const row = (id: string, revision = 1, title = `synced ${revision}`, project = 'p'): RowChange => ({
  op: 'upsert',
  row: { id, project_id: project, revision, title, workspace_id: WS },
});

/** `engine`, with its transactions and statements counted. */
function counting(engine: PgliteEngine) {
  const count = { statements: 0, transactions: 0 };
  const counted: PgliteEngine = {
    ...engine,
    exec(sql) {
      count.statements += 1;
      return engine.exec(sql);
    },
    query(sql, params) {
      count.statements += 1;
      return engine.query(sql, params);
    },
    read(sql, params) {
      count.statements += 1;
      return engine.read(sql, params);
    },
    transaction(fn) {
      count.transactions += 1;
      return engine.transaction((tx) =>
        fn({
          ...tx,
          exec(sql) {
            count.statements += 1;
            return tx.exec(sql);
          },
          query(sql, params) {
            count.statements += 1;
            return tx.query(sql, params);
          },
        })
      );
    },
  };
  return { count, engine: counted };
}

const engines: PgliteEngine[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.allSettled(engines.splice(0).map((engine) => engine.close()));
});

describe('a batch of 50,000 rows', () => {
  const ROWS = 50_000;
  const batch = [
    { op: 'reset' } as const,
    ...Array.from({ length: ROWS }, (_, n) => row(`note-${n}`)),
    { op: 'snapshot-end' } as const,
  ];

  it('lets a write in after one chunk, and shows the page the old rows, then the new ones', async () => {
    const inner = await openEngine({ dataDir: 'memory://' });
    engines.push(inner);
    const { count, engine } = counting(inner);
    const flush = vi.spyOn(PGlite.prototype, 'syncToFs');
    const total: ProjectionDefinition<unknown, number> = {
      name: 'total',
      async query(db) {
        const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM notes');
        return { count: 1, rows: rows.map((it) => it.n), start: 0 };
      },
      rowEq: (a, b) => a === b,
      tables: ['notes'],
    };
    const events: StoreEvent[] = [];
    /** The transactions of the batch stored when each event was sent. */
    const at = new Map<StoreEvent, number>();
    const createCore = createStoreCore<Note, 'notes'>({
      openEngine: async () => engine,
      projections: [total],
      schema: SCHEMA,
      submit: () => ({ submit: () => new Promise(() => {}) }),
      tables: {
        notes: { columns: COLUMNS, project: { column: 'project_id' }, workspace: 'workspace_id' },
      },
    });
    let before = 0;
    const leader = createLeader({
      channel: undefined,
      clientId: 'tab-a',
      createCore,
      emitToTab(event) {
        at.set(event, count.transactions - before);
        events.push(event);
      },
    });
    const until = (kind: StoreEvent['kind']) =>
      vi.waitFor(() => expect(events.map((it) => it.kind)).toContain(kind), {
        interval: 1,
        timeout: 100_000,
      });
    leader.handleTabRequest({
      dataDir: 'memory://',
      kind: 'boot',
      userId: 'user-1',
      workspaceId: WS,
    });
    leader.handleTabRequest({
      changes: [row('old')],
      kind: 'sync',
      requestId: 'old',
      table: 'notes',
    });
    leader.handleTabRequest({
      kind: 'subscribe',
      params: {},
      projection: 'total',
      subscriptionId: 'total',
    });
    await until('synced');
    events.length = 0;

    before = count.transactions;
    const statements = count.statements;
    flush.mockClear();
    leader.handleTabRequest({ changes: batch, kind: 'sync', requestId: 'large', table: 'notes' });
    await vi.waitFor(() => expect(count.transactions - before).toBe(3), {
      interval: 1,
      timeout: 100_000,
    });
    leader.handleTabRequest({
      kind: 'emit',
      requestId: 'write',
      spec: {
        auditLabel: 'note.edit',
        change: { title: 'mine' },
        entityId: 'old',
        entityTable: 'notes',
        expectedRevision: 1,
        id: 'i1',
        ts: 1,
      },
    });
    await until('emitted');
    const emitted = events.find((it) => it.kind === 'emitted');
    // It arrived during the third chunk, and was stored before the fourth began.
    expect(emitted && at.get(emitted)).toBe(3);
    expect(events.map((it) => it.kind)).not.toContain('synced');
    await until('synced');

    // The old table until the last chunk.
    await vi.waitFor(() => {
      const totals = events.flatMap((it) =>
        it.kind === 'delta' && it.delta?.type === 'patch' ? it.delta.changes.map((c) => c.row) : []
      );
      expect(totals).toEqual([ROWS]);
    });

    // As one transaction it was 50,001 statements, 1 transaction and 2 flushes.
    const chunks = Math.ceil(ROWS / SYNC_CHUNK_ROWS) + 1;
    expect(chunks).toBe(26);
    const others = 1; // the write
    const reads = 2; // the query it and the batch each ran again, which flushes nothing
    expect({
      flushes: flush.mock.calls.length - others,
      statements: count.statements - statements - others - reads,
      transactions: count.transactions - before,
    }).toEqual({ flushes: 2 * chunks, statements: ROWS + 2, transactions: chunks });
    await leader.dispose();
  }, 120_000);
});

/** What a page or the feed asks for, one after the other. */
type Op =
  | { readonly changes: ReadonlyArray<RowChange>; readonly kind: 'batch' }
  | { readonly kind: 'answers' }
  | { readonly kind: 'dismiss' }
  | { readonly kind: 'evict'; readonly project: string }
  | { readonly entity: string; readonly isCreate: boolean; readonly kind: 'write' };

const isUsers = (op: Op): boolean => op.kind === 'write' || op.kind === 'dismiss';

describe('every order the lanes allow', () => {
  const ENTITIES = ['a', 'b', 'c', 'd'];
  const PROJECTS = ['p', 'q'];
  const LAST_REVISION = 4;

  // Each entity has one write at most: which of two writes to one entity is sent, and which is
  // replaced before that, is the user's timing and not the lanes'. So is whether a write was answered
  // before a revocation, which is why the conflict names a project that nobody revokes.
  const VERDICTS: Readonly<Record<string, ServerResult<Note>>> = {
    a: { rebaseSiblings: true, serverRevision: 2, type: 'ack' },
    b: { type: 'reject' },
    c: {
      currentRevision: 3,
      currentValue: { project_id: 'r', title: 'theirs', workspace_id: WS },
      type: 'conflict',
    },
    d: { rebaseSiblings: true, serverRevision: 3, type: 'ack' },
    new: { rebaseSiblings: true, serverRevision: 1, type: 'ack' },
  };

  const rowArb = fc
    .record({
      id: fc.constantFrom(...ENTITIES),
      project: fc.constantFrom(...PROJECTS),
      revision: fc.integer({ max: LAST_REVISION, min: 1 }),
    })
    .map(({ id, project, revision }) => row(id, revision, `${id}${revision}`, project));
  const changeArb = fc.oneof(
    { arbitrary: rowArb, weight: 4 },
    {
      arbitrary: fc
        .constantFrom(...ENTITIES)
        .map((id): RowChange => ({ key: { id }, op: 'delete' })),
      weight: 1,
    }
  );
  const batchArb = fc
    .record({
      changes: fc.array(changeArb, { maxLength: 5, minLength: 1 }),
      ending: fc.constantFrom('marker', 'open'),
      isSnapshot: fc.boolean(),
    })
    .map(({ changes, ending, isSnapshot }): Op => ({
      changes: isSnapshot
        ? [
            { op: 'reset' },
            ...changes,
            ...(ending === 'marker' ? [{ op: 'snapshot-end' } as const] : []),
          ]
        : changes,
      kind: 'batch',
    }));
  const programArb = fc
    .record({
      others: fc.array(
        fc.oneof(
          { arbitrary: batchArb, weight: 4 },
          { arbitrary: fc.constant<Op>({ kind: 'answers' }), weight: 2 },
          { arbitrary: fc.constant(null).map((): Op => ({ kind: 'dismiss' })), weight: 1 },
          {
            arbitrary: fc
              .constantFrom(...PROJECTS)
              .map((project): Op => ({ kind: 'evict', project })),
            weight: 1,
          }
        ),
        { maxLength: 4, minLength: 1 }
      ),
      writes: fc.uniqueArray(fc.constantFrom(...ENTITIES, 'new'), { maxLength: 3, minLength: 1 }),
    })
    .chain(({ others, writes }) =>
      fc.tuple(...writes.map(() => fc.nat({ max: others.length }))).map((places) => {
        const program: Op[] = [...others];
        for (const [index, entity] of writes.entries()) {
          program.splice(places[index] ?? 0, 0, {
            entity,
            isCreate: entity === 'new',
            kind: 'write',
          });
        }
        return plausible(program);
      })
    );

  /**
   * `program` as a server could send it: revisions of a row never go back, and each is one row. A row
   * that comes back after a delete is newer than every write the server took.
   */
  function plausible(program: ReadonlyArray<Op>): ReadonlyArray<Op> {
    const revisions = new Map<string, number>();
    const rows = new Map(
      ENTITIES.map((id, n) => [`${id}1`, row(id, 1, `${id}1`, PROJECTS[n % 2])])
    );
    return program.map((op) => {
      if (op.kind !== 'batch') return op;
      const changes = op.changes.map((change) => {
        if (change.op === 'delete') revisions.set(String(change.key['id']), LAST_REVISION);
        if (change.op !== 'upsert') return change;
        const {
          id,
          project_id: project,
          revision: asked,
        } = change.row as unknown as {
          id: string;
          project_id: string;
          revision: number;
        };
        const revision = Math.max(asked, revisions.get(id) ?? 1);
        revisions.set(id, revision);
        const key = `${id}${revision}`;
        const known = rows.get(key) ?? row(id, revision, key, project);
        rows.set(key, known);
        return known;
      });
      return { changes, kind: 'batch' };
    });
  }

  /** Where a user request runs: before step `step` of the others, or before a later chunk of it. */
  interface Place {
    readonly chunk: number;
    readonly step: number;
  }

  /**
   * Runs `program` with its user requests at `places`, one place for each, and gives the end state and
   * how many chunks each of the other steps had.
   */
  async function run(
    engine: PgliteEngine,
    program: ReadonlyArray<Op>,
    places: ReadonlyArray<Place>
  ) {
    await engine.exec(
      `DELETE FROM intents; DELETE FROM notes;
       INSERT INTO notes (id, workspace_id, project_id, title, revision) VALUES
         ${ENTITIES.map((id, n) => `('${id}', '${WS}', '${PROJECTS[n % 2]}', '${id}1', 1)`).join(', ')};`
    );
    const seed = Object.fromEntries(
      ENTITIES.map((id, n) => [
        id,
        {
          revision: 1,
          value: { project_id: PROJECTS[n % 2] ?? '', title: `${id}1`, workspace_id: WS },
        },
      ])
    );
    const coordinator = await bootCoordinator<Note, 'notes'>({
      base: { notes: seed },
      engine,
      entities: SCHEMA.entities,
      submit: { submit: async (intent) => VERDICTS[intent.entityId] ?? { type: 'reject' } },
      userId: 'user-1',
      workspaceId: WS,
    });
    const sink = createSyncBackSinks<Note>(
      createBaseTableSink(engine, [{ columns: COLUMNS, table: 'notes' }], { chunkRows: 2 }),
      [{ coordinator, overlayTable: 'notes' }]
    );
    const users = program.filter(isUsers);
    const others = program.filter((op) => !isUsers(op));
    let next = 0;
    /** The dismissals with no notice to dismiss. */
    const unseen = new Set<Op>();
    async function runUsers(step: number, chunk: number): Promise<void> {
      for (;;) {
        const place = places[next];
        const op = users[next];
        if (op === undefined || place?.step !== step || place.chunk !== chunk) return;
        next += 1;
        if (op.kind === 'write') {
          await coordinator.emit({
            auditLabel: 'note.edit',
            change: op.isCreate
              ? { project_id: 'p', title: 'mine', workspace_id: WS }
              : { title: 'mine' },
            entityId: asEntityId(op.entity),
            entityTable: 'notes',
            expectedRevision: op.isCreate ? 0 : 1,
            id: asIntentId(`write ${op.entity}`),
            ts: 1,
          });
        } else {
          if (!coordinator.hasReject()) unseen.add(op);
          await coordinator.acknowledgeReject(asIntentId('write b'));
        }
      }
    }
    const chunks: number[] = [];
    for (const [step, op] of others.entries()) {
      await runUsers(step, 0);
      let chunk = 0;
      if (op.kind === 'batch') {
        await sink.applyChanges('notes', op.changes, () => runUsers(step, (chunk += 1)));
      } else if (op.kind === 'answers') await coordinator.flush();
      else if (op.kind === 'evict') {
        await evictProject({
          coordinator,
          engine,
          projectId: asProjectId(op.project),
          scopedTables: { notes: { column: 'project_id', idColumn: 'id', kind: 'direct' } },
        });
      }
      chunks.push(chunk + 1);
    }
    await runUsers(others.length, 0);
    expect(next).toBe(users.length);
    await coordinator.flush();

    const stored = await engine.query('SELECT id, title, revision FROM notes ORDER BY id');
    // Without the confirmed edits of an entity that has no row. They show nothing. One is collected by
    // a delete that comes after it, and stays when the delete came first, as for a user who edits a row
    // another user has just deleted.
    const isIdle = `status = 'confirmed' AND expected_revision > 0
      AND NOT EXISTS (SELECT FROM notes WHERE notes.id = entity_id)`;
    const log = await engine.query<{ id: string; status: string }>(
      `SELECT id, status, expected_revision, server_revision FROM intents
       WHERE NOT (${isIdle}) ORDER BY id`
    );
    const byId = (a: { intentId: string }, b: { intentId: string }): number =>
      a.intentId.localeCompare(b.intentId);
    const state = {
      conflicts: [...coordinator.listConflicts()].sort(byId),
      log: log.rows,
      rejects: [...coordinator.listRejects()].sort(byId),
      shown: [...ENTITIES, 'new'].map((id) => coordinator.project('notes', asEntityId(id))),
      stored: stored.rows,
    };
    return { chunks, state, unseen };
  }

  /** The order of arrival: each user request before the first other step that arrived after it. */
  function arrival(program: ReadonlyArray<Op>): Place[] {
    let step = 0;
    return program.flatMap((op) => {
      if (isUsers(op)) return [{ chunk: 0, step }];
      step += 1;
      return [];
    });
  }

  /** Every list of places the lanes allow, for others that have `chunks`. */
  function allowed(program: ReadonlyArray<Op>, chunks: ReadonlyArray<number>): Place[][] {
    const others = program.filter((op) => !isUsers(op));
    const all: Place[] = [
      ...others.flatMap((_, step) =>
        Array.from({ length: chunks[step] ?? 1 }, (_none, chunk) => ({ chunk, step }))
      ),
      { chunk: 0, step: others.length },
    ];
    const isBarrier = (step: number): boolean => others[step]?.kind === 'evict';
    const users = program.filter(isUsers);
    const candidates = arrival(program).map(({ step: arrived }, user) => {
      // Not across a step that runs alone, in either direction, and before a flush that came later. A
      // notice is dismissed after the answer that caused it. And a create is sent by the flush that sent
      // it in the order of arrival: a snapshot collects a create confirmed before it, so when the server
      // answers decides there.
      const op = users[user];
      const followsAnswers = op?.kind === 'dismiss' || (op?.kind === 'write' && op.isCreate);
      const isAhead = (step: number): boolean =>
        isBarrier(step) || (followsAnswers && others[step]?.kind === 'answers');
      let from = arrived;
      while (from > 0 && !isAhead(from - 1)) from -= 1;
      let to = arrived;
      while (to < others.length && !isBarrier(to) && others[to]?.kind !== 'answers') to += 1;
      return all.filter(
        ({ step, chunk }) => step >= from && (step < to || (step === to && chunk === 0))
      );
    });
    const index = (place: Place): number => all.indexOf(place);
    let lists: Place[][] = [[]];
    for (const places of candidates) {
      lists = lists.flatMap((list) => {
        const last = list.at(-1);
        return places
          .filter((place) => last === undefined || index(place) >= index(last))
          .map((place) => [...list, place]);
      });
    }
    return lists;
  }

  // A program allows 11 orders on average and up to a few hundred, so without a limit the time of a run
  // depends on the draw. Three programs in four have fewer than this and are tried whole.
  const PROGRAMS = 60;
  const ORDERS_PER_PROGRAM = 16;

  /** `list`, or `count` of its items spread evenly over it, the first and the last among them. */
  function evenly<T>(list: ReadonlyArray<T>, count: number): ReadonlyArray<T> {
    if (list.length <= count) return list;
    const step = (list.length - 1) / (count - 1);
    return Array.from({ length: count }, (_, n) => list[Math.round(n * step)] as T);
  }

  it('leaves the store as the order of arrival does', async ({ onTestFailed }) => {
    // Tells a slow runner from a large draw. A failed program is shrunk, which tries more of them.
    const tried = { orders: 0, ordersAllowed: 0, programs: 0 };
    onTestFailed(() => console.error('the lane orders tried until the test failed:', tried));
    const engine = await openEngine({ dataDir: 'memory://' });
    engines.push(engine);
    await bootSchema(engine, SCHEMA, 'user-1', WS);
    await fc.assert(
      fc.asyncProperty(programArb, async (generated) => {
        tried.programs += 1;
        let program = generated;
        let serial = await run(engine, program, arrival(program));
        if (serial.unseen.size > 0) {
          const { unseen } = serial;
          program = generated.filter((op) => !unseen.has(op));
          serial = await run(engine, program, arrival(program));
        }
        const arrived = JSON.stringify(arrival(program));
        const others = allowed(program, serial.chunks).filter(
          (places) => JSON.stringify(places) !== arrived
        );
        tried.ordersAllowed += others.length;
        for (const places of evenly(others, ORDERS_PER_PROGRAM)) {
          tried.orders += 1;
          const { state } = await run(engine, program, places);
          expect(state, JSON.stringify(places)).toEqual(serial.state);
        }
      }),
      { numRuns: PROGRAMS }
    );
    expect(tried.orders).toBeGreaterThan(100);
  }, 120_000);
});
