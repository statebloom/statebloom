// Throwaway: a page made with `createOptimisticStore` over the real core and engine, with every message
// between them delayed at random (#692 review). It checks the page, which store-model.ts leaves out.
import type { ProjectionDelta } from '@statebloom/boundaries';
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkerLike } from './client.js';
import { createQueryBuilder } from './client-db.js';
import { openEngine } from './engine.js';
import type { ServerResult } from './intent/machine.js';
import { createOptimisticStore } from './optimistic-store.js';
import { optimisticEntity, type EntityOverlayDefinition } from './projection/entity-overlay.js';
import type { OptimisticProjection } from './projection/optimistic.js';
import type { ProjectionDefinition } from './projection/registry.js';
import { runStoreCore } from './run-store-core.js';
import { createStoreCore } from './store-core.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const schema = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (id integer PRIMARY KEY, workspace_id uuid NOT NULL, project_id integer NOT NULL,
  title text, body text, revision integer NOT NULL, deleted_at timestamptz);`,
};
interface Value {
  body?: string;
  project_id?: number;
  title?: string;
  workspace_id?: string;
}
interface Row {
  body: string | null;
  id: number;
  optimistic: boolean;
  project_id: number;
  title: string | null;
}
const overlay: EntityOverlayDefinition<never> = {
  baseTable: 'notes',
  passthroughTypes: {},
  scopeColumns: [
    { name: 'workspace_id', pgType: 'uuid' },
    { name: 'project_id', pgType: 'integer' },
  ],
};
const rowsOf: OptimisticProjection<Row, Value> = {
  name: 'notes',
  optimistic: {
    apply: (row, { body = row.body, title = row.title }) =>
      ({ ...row, body, optimistic: true, title }) as Row,
    key: (row) => row.id,
    table: 'notes',
  },
};
const notes: ProjectionDefinition<unknown, Row> = {
  ...rowsOf,
  async query(engine, _params, { start, end } = { start: 0, end: 50 }) {
    const qb = createQueryBuilder<object>();
    const all = qb
      .selectFrom(optimisticEntity(qb, overlay, ['title', 'body']).as('t'))
      .select(['t.id', 't.title', 't.body', 't.project_id', 't.optimistic'])
      .orderBy('t.id')
      .compile();
    const { rows } = await engine.query<Row>(all.sql, all.parameters);
    return { count: rows.length, rows: rows.slice(start, end), start };
  },
  rowEq: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  tables: ['notes'],
};

let page: EventTarget;
const asks = (): boolean => !page.dispatchEvent(new Event('beforeunload', { cancelable: true }));
beforeEach(() => {
  page = new EventTarget();
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sleep = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function play(seed: number): Promise<Record<string, number>> {
  let state = seed + 1;
  const random = (n: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
  const log: string[] = [];
  const reached: Record<string, number> = {};
  const reach = (what: string): void => void (reached[what] = (reached[what] ?? 0) + 1);
  /** An ordered pipe that delays each message. */
  function pipe<T>(to: (it: T) => void): (it: T) => void {
    let last = Promise.resolve();
    return (it) => {
      const copy = structuredClone(it);
      const turns = random(4);
      last = last.then(async () => {
        for (let i = 0; i < turns; i++) await sleep();
        to(copy);
      });
    };
  }

  interface ServerRow {
    body: string | null;
    project_id: number;
    revision: number;
    title: string | null;
  }
  const server = new Map<number, ServerRow>();
  const changed = new Set<number>();
  const applied = new Map<string, number>();
  const answered = new Set<string>();
  const revoked = new Set<number>();
  const due: Array<() => void> = [];
  const refusals = new Set<string>();

  const engine = await openEngine();
  const worker: WorkerLike = {
    onmessage: null,
    postMessage: pipe((req) => handle(req)),
    terminate() {},
  };
  const handle = runStoreCore(
    createStoreCore<Value, 'notes'>({
      openEngine: async () => engine,
      projections: [notes],
      retryAttemptCap: Number.POSITIVE_INFINITY,
      scheduleRetry: (run) => due.push(run),
      schema,
      submit: () => ({
        async submit(intent): Promise<ServerResult<Value>> {
          for (let i = random(5); i > 0; i--) await sleep();
          const id = Number(intent.entityId);
          log.push(`server gets ${intent.id}`);
          const before = applied.get(intent.id);
          if (before !== undefined) {
            answered.add(intent.id);
            return { kind: 'ack', rebaseSiblings: true, serverRevision: before };
          }
          if (random(8) === 0) return { kind: 'retry', retryAfterMs: 1 };
          const row = server.get(id);
          const project = row?.project_id ?? intent.change.project_id ?? 0;
          if (revoked.has(project) || random(8) === 0 || (intent.op !== 'create' && !row)) {
            answered.add(intent.id);
            refusals.add(intent.id);
            return { kind: 'reject' };
          }
          if ((row?.revision ?? 0) !== intent.expectedRevision) {
            answered.add(intent.id);
            refusals.add(intent.id);
            return {
              kind: 'conflict',
              serverRevision: row?.revision ?? 1,
              serverValue: { id, workspace_id: WS, ...row } as Value,
            };
          }
          const revision = intent.expectedRevision + 1;
          server.set(id, {
            body: null,
            project_id: project,
            title: null,
            ...row,
            ...(intent.change as object),
            revision,
          } as ServerRow);
          applied.set(intent.id, revision);
          changed.add(id);
          if (random(8) === 0) throw new Error('the answer was lost');
          answered.add(intent.id);
          return { kind: 'ack', rebaseSiblings: true, serverRevision: revision };
        },
      }),
      tables: {
        notes: {
          columns: ['title', 'body'],
          overlay,
          project: { column: 'project_id' },
          workspace: 'workspace_id',
        },
      },
    }),
    pipe((event) => {
      if (event.kind === 'syncState') {
        // A refused create takes the edits behind it down without asking the server.
        for (const it of event.state.rejects) answered.add(it.intentId);
        log.push(`state ${event.state.pending} refused ${event.state.rejects.map((it) => it.intentId).join()} conflicts ${event.state.conflicts.map((it) => it.intentId).join()}`);
      } else if (event.kind !== 'delta' && event.kind !== 'answered') log.push(event.kind);
      worker.onmessage?.({ data: event });
    })
  );
  const inner = worker.postMessage;
  worker.postMessage = (req) => {
    if ('spec' in req) {
      const { change, entityId, id, op } = req.spec;
      log.push(`emit ${id} ${op} ${entityId} ${JSON.stringify(change)}`);
    } else if (req.kind === 'sync') {
      log.push(`feed ${req.changes.map((it) => ('row' in it ? `${String(it.row['id'])}@${String(it.row['revision'])}` : it.op)).join()}`);
    } else log.push(`page posts ${req.kind}`);
    inner(req);
  };
  const store = await createOptimisticStore<'notes'>({
    optimistic: [rowsOf as OptimisticProjection<unknown>],
    schedule: (flush) => void setTimeout(flush, random(3)),
    userId: 'u',
    watchdog: { startTimer: () => () => {} },
    worker,
    workspaceId: WS,
  });

  const source = store.source<object, Row>('notes');
  interface View {
    asked?: { end: number; start: number };
    count: number;
    off(): void;
    rows: Map<number, Row>;
  }
  const views: View[] = [];
  let isSettled = (_row: Row): boolean => true;
  const violations: string[] = [];
  function open(): void {
    const view: View = { count: 0, off: () => {}, rows: new Map() };
    view.off = source.subscribe({}, (delta: ProjectionDelta<Row>) => {
      if (delta.kind === 'reset') {
        view.rows = new Map(delta.result.rows.map((row, i) => [delta.result.start + i, row]));
        view.count = delta.result.count;
      } else if (delta.kind === 'patch') {
        for (const { pos, row } of delta.changes) view.rows.set(pos, row as Row);
        view.count = delta.count;
      }
      for (const row of view.rows.values()) {
        if (!isSettled(row)) violations.push(`a row of a revoked project shows: ${row.id}`);
      }
    });
    views.push(view);
  }
  open();

  const stored = new Set<string>();
  const failed = new Set<string>();
  const gone = new Set<string>();
  const projectOf = new Map<string, number>();
  /** The writes a later one to the same row and keys may replace unsent, which is agreed behavior. */
  const replaceable = new Set<string>();
  const keysOf = new Map<string, { keys: string[]; n: number }>();
  /** Every write the page made that nothing has answered. */
  function check(when: string): void {
    const open = [...projectOf.keys()].filter(
      (id) => !answered.has(id) && !failed.has(id) && !gone.has(id) && !replaceable.has(id)
    );
    if (open.length > 0 && !asks()) violations.push(`${when}: no question with ${open.join()}`);
  }

  let nextId = 0;
  let nextNote = 0;
  function write(): void {
    const id = `w${seed}-${nextId++}`;
    const shown = [...(views[0]?.rows.values() ?? [])];
    const row = random(3) === 0 ? undefined : shown[random(Math.max(1, shown.length))];
    const field = (['title', 'body'] as const)[random(2)] ?? 'title';
    const project = row?.project_id ?? 1 + random(2);
    if (row === undefined && revoked.has(project)) return;
    projectOf.set(id, project);
    const change: Record<string, unknown> =
      row === undefined
        ? { project_id: project, title: id, workspace_id: WS }
        : { [field]: id, ...(random(3) === 0 && { title: id }) };
    const n = row?.id ?? ++nextNote;
    const keys = Object.keys(change);
    for (const [earlier, it] of keysOf) {
      if (it.n === n && it.keys.every((key) => keys.includes(key))) replaceable.add(earlier);
    }
    keysOf.set(id, { keys, n });
    reach(row ? 'update' : 'create');
    void store
      .emit({
        auditLabel: 'note.edit',
        change,
        createdAt: 1,
        entityId: String(n),
        entityTable: 'notes',
        expectedRevision: row ? Math.max(1, server.get(n)?.revision ?? 1) : 0,
        id,
        op: row ? 'update' : 'create',
      })
      .then(
        () => void stored.add(id),
        () => {
          failed.add(id);
          reach('not stored');
        }
      );
    check('after emit');
  }
  const feed = (isSnapshot: boolean): Promise<void> => {
    const ids = isSnapshot ? [...server.keys()] : [...changed];
    changed.clear();
    const rows = ids.flatMap((id) => {
      const row = server.get(id);
      return row && !revoked.has(row.project_id)
        ? [{ op: 'upsert' as const, row: { deleted_at: null, id, workspace_id: WS, ...row } }]
        : [];
    });
    return store.applyChanges(
      'notes',
      isSnapshot ? [{ op: 'reset' }, ...rows, { op: 'snapshot-end' }] : rows
    );
  };

  for (let step = 0; step < 30; step++) {
    const what = random(20);
    if (what < 9) write();
    else if (what < 12) store.flush();
    else if (what < 15) {
      reach('feed');
      void feed(random(3) === 0);
    } else if (what === 15) {
      const id = [...server.keys()][random(server.size)];
      const row = id === undefined ? undefined : server.get(id);
      if (id !== undefined && row !== undefined) {
        reach('foreign edit');
        server.set(id, { ...row, revision: row.revision + 1, title: `foreign ${step}` });
        changed.add(id);
      }
    } else if (what === 16) {
      if (views.length < 3) open();
      else views.pop()?.off();
    } else if (what === 17) for (const run of due.splice(0)) run();
    else if (what === 18 && step > 12 && revoked.size === 0) {
      reach('revoke');
      revoked.add(1);
      await store.revokeProject(asProjectId('1'));
      for (const [id, project] of projectOf) if (project === 1) gone.add(id);
      isSettled = (row) => row.project_id !== 1;
      for (const { rows } of views) {
        for (const row of rows.values()) {
          if (!isSettled(row)) violations.push(`after the revocation the page shows ${row.id}`);
        }
      }
      store.subscribeSyncState<Value>(({ conflicts }) => {
        // A refused edit of a row the log no longer ties to a project stays, as the README says.
        for (const it of conflicts) {
          if (projectOf.get(it.intentId) === 1) {
            violations.push(`a notice of it: ${it.intentId} ${it.op} ${it.entityId} ${JSON.stringify(it)}`);
          }
        }
      })();
    }
    for (let i = random(4); i > 0; i--) await sleep();
    check(`step ${step}`);
  }

  // Everything is answered and delivered.
  await vi.waitFor(
    async () => {
      for (const run of due.splice(0)) run();
      store.flush();
      const { pending } = await store.syncState();
      if (pending > 0) throw new Error(`${pending} pending`);
    },
    { interval: 5, timeout: 5000 }
  );
  await feed(true);
  const fresh = await source.query({});
  await vi.waitFor(
    () => {
      for (const { count, rows } of views) {
        expect({ count, rows: [...rows.values()] }).toEqual({
          count: fresh.count,
          rows: fresh.rows,
        });
      }
    },
    { interval: 5, timeout: 1000 }
  );
  for (const row of fresh.rows) {
    const { body, title } = server.get(row.id) ?? {};
    expect({ ...row, seed }).toMatchObject({ body, optimistic: false, seed, title });
  }
  for (const id of stored) {
    if (!answered.has(id) && !gone.has(id)) reach('replaced unsent');
  }
  if (asks()) violations.push('it asks with nothing unanswered');
  if (violations.length > 0) {
    throw new Error(`${violations.join('\n')}\n${log.join('\n')}\nEND`);
  }
  await store.dispose();
  return reached;
}

it('the page agrees with the worker, asks while a write is unanswered, and shows nothing revoked', async () => {
  const total: Record<string, number> = {};
  for (let seed = 0; seed < 40; seed++) {
    const reached = await play(seed).catch((error: unknown) => {
      throw new Error(`seed ${seed}: ${error instanceof Error ? error.message : ''}`, {
        cause: error,
      });
    });
    for (const [what, n] of Object.entries(reached)) total[what] = (total[what] ?? 0) + n;
  }
  process.stderr.write(`REACHED ${JSON.stringify(total)}\n`);
}, 120_000);
