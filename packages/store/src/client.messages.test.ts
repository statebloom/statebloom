// What one `emit()` costs between a page and its worker while one subscription is open: the page's
// handle over the default store core and a real engine, with every message in both directions
// counted. The lists are exact, so a second `delta`, or a request more, fails here. A write that
// leaves the window as it was still gets a `delta`: it has no change and names the write, which
// `createOptimisticStore` waits for. Node has no page to unload, so the `syncState` messages that a page
// gets for `warnBeforeUnload` are not among them.
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createQueryBuilder } from './client-db.js';
import { createSyncedStore, type StoreHandle } from './client.js';
import type { StoreTables } from './core-tables.js';
import { openEngine, type PgliteEngine } from './engine.js';
import { optimisticEntity, type EntityOverlayDescriptor } from './projection/entity-overlay.js';
import type { ProjectionDefinition } from './projection/registry.js';
import { createStoreCore } from './store-core.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const PROJECT = asProjectId('00000000-0000-4000-8000-0000000000a1');
const SCHEMA = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id integer PRIMARY KEY,
  workspace_id uuid NOT NULL,
  project_id uuid,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);
`,
  version: 1,
};
const overlay: EntityOverlayDescriptor<never> = {
  baseTable: 'notes',
  passthroughTypes: {},
  scopeColumns: [
    { name: 'workspace_id', pgType: 'uuid' },
    { name: 'project_id', pgType: 'uuid' },
  ],
};
const TABLES = {
  notes: {
    columns: ['title'],
    overlay,
    project: { column: 'project_id' },
    workspace: 'workspace_id',
  },
} satisfies StoreTables;

interface Row {
  id: number;
  title: string;
}

const notes: ProjectionDefinition<unknown, Row> = {
  name: 'notes',
  async query(engine, _params, window = { end: 100, start: 0 }) {
    const { parameters, sql } = createQueryBuilder<object>()
      .selectFrom(optimisticEntity(createQueryBuilder<object>(), overlay, ['title']).as('t'))
      .select(['t.id as id', 't.title as title'])
      .orderBy('t.id')
      .compile();
    const { rows } = await engine.query<Row>(sql, parameters);
    return { count: rows.length, rows: rows.slice(window.start, window.end), start: window.start };
  },
  rowEq: (a, b) => a.id === b.id && a.title === b.title,
  tables: ['notes'],
};

let engine: PgliteEngine | undefined;
let store: StoreHandle<'notes'> | undefined;
afterEach(async () => {
  await store?.destroy();
  store = undefined;
  engine = undefined;
});

/**
 * A store of three notes whose subscription shows the first two. With `secondDelta` the core posts
 * every `delta` twice: the regression the exact lists below have to show.
 */
async function subscribed({ secondDelta = false } = {}) {
  /** Every message since the last `splice`, by direction: its kind, and a `delta`'s content. */
  const toWorker: string[] = [];
  const toPage: string[] = [];
  let onmessage: ((e: { data: never }) => void) | null = null;
  const core = createStoreCore<object, 'notes'>({
    async openEngine() {
      engine = await openEngine();
      return engine;
    },
    projections: [notes],
    schema: SCHEMA,
    submit: () => ({ submit: () => new Promise(() => {}) }),
    tables: TABLES,
  })(function post(event, again = secondDelta) {
    toPage.push(
      event.kind === 'delta'
        ? `delta: ${event.delta?.type ?? 'no change'}, ${event.writes?.length ?? 0} write(s)`
        : event.kind
    );
    onmessage?.({ data: structuredClone(event) as never });
    if (again && event.kind === 'delta') post(event, false);
  });
  const handle = await createSyncedStore<'notes'>({
    schedule: (flush) => flush(),
    userId: 'user-a',
    watchdog: { startTimer: () => () => {} },
    worker: {
      postMessage(request) {
        toWorker.push(request.kind);
        void core.handle(structuredClone(request));
      },
      set onmessage(listener) {
        onmessage = listener;
      },
      get onmessage() {
        return onmessage;
      },
      terminate() {},
    },
    workspaceId: WS,
  });
  store = handle;

  /** Resolves once the core has nothing under way: an engine runs its calls in turn. */
  const settled = async (): Promise<void> => {
    for (let last = -1; last !== toPage.length;) {
      last = toPage.length;
      for (let turn = 0; turn < 5; turn++) await engine!.query('SELECT 1');
    }
  };

  await handle.applyChanges(
    'notes',
    [1, 2, 3].map((id) => ({
      op: 'upsert' as const,
      row: { id, project_id: PROJECT, revision: 1, title: `note ${id}`, workspace_id: WS },
    }))
  );
  const titles: string[][] = [];
  const source = handle.source<object, Row>('notes');
  source.subscribe({}, (delta) => {
    if (delta.type === 'reset') titles.push(delta.result.rows.map((row) => row.title));
    else if (delta.type === 'patch') titles.push(delta.changes.map(({ row }) => row!.title));
  });
  source.setWindow!(0, 2);
  await settled();
  toWorker.splice(0);
  toPage.splice(0);
  titles.splice(0);

  return {
    async edit(entityId: string, title: string) {
      await handle.emit({
        auditLabel: 'note.edit',
        change: { title },
        entityId,
        entityTable: 'notes',
        op: 'update',
        expectedRevision: 1,
        id: '00000000-0000-4000-8000-000000000001',
        createdAt: 1,
      });
      await settled();
      return { titles, toPage, toWorker };
    },
  };
}

describe('messages for one emit with one open subscription', () => {
  it('are one request, one answer and one patch when the write changes the window', async () => {
    const { edit } = await subscribed();
    expect(await edit('1', 'edited')).toEqual({
      titles: [['edited']],
      toPage: ['emitted', 'delta: patch, 1 write(s)'],
      toWorker: ['emit'],
    });
  });

  it('show a second delta when one is planted', async () => {
    const { edit } = await subscribed({ secondDelta: true });
    expect((await edit('1', 'edited')).toPage).toEqual([
      'emitted',
      'delta: patch, 1 write(s)',
      'delta: patch, 1 write(s)',
    ]);
  });

  it('are the same, with an empty delta, when the write leaves the window as it was', async () => {
    const { edit } = await subscribed();
    expect(await edit('3', 'edited')).toEqual({
      titles: [],
      toPage: ['emitted', 'delta: no change, 1 write(s)'],
      toWorker: ['emit'],
    });
  });
});
