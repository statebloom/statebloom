// `createSyncedStore` for a page that shows its own writes before the store worker answers.
//
// It stands between the handle and its worker. For each subscription of a declared projection it keeps the
// worker's rows and the writes not answered yet, in the order they were made, and passes on the rows with
// those writes applied. Everything else goes through untouched, so `createSyncedStore` knows nothing of it and a
// page that does not use it loads none of it.
//
// When a write stops being applied, so that no older value shows in between:
//   - a `delta` names it in `writes`: from there on the worker's rows take it into account. It goes in the
//     same step as that delta is applied, which may have no rows when the window did not change;
//   - its `emit` rejects: the rows go back to what the worker sent;
//   - the first rows of a subscription arrive and the write was stored before it was opened. No `delta`
//     names that write, and the rows are not the answer to the `subscribe` when its query failed.
// An `emitted` alone ends nothing: it arrives before the query that reads the write.
//
// A subscription opened while a write is unanswered applies it too: the query of its first window may run
// before the write is stored.
import type { RowPatch } from '@statebloom/boundaries';
import { asEntityId } from '@statebloom/core';
import {
  createSyncedStore,
  nextFrame,
  type StoreHandle,
  type StoreOptions,
  type WorkerLike,
} from './client.js';
import { ClientSchemaError } from './client-schema-error.js';
import { idKey, integerId } from './id-key.js';
import { jsonChange } from './intent/json-change.js';
import type { OptimisticProjection } from './projection/optimistic.js';
import type { StoreEvent, WireNewIntent } from './protocol.js';

/** What {@link createOptimisticStore} takes. */
export interface OptimisticStoreOptions extends StoreOptions {
  /** The projections whose rows show a write at once, one entry for each name. */
  optimistic: ReadonlyArray<OptimisticProjection<unknown>>;
}

/** A write the page made and the worker has not answered. */
interface Write {
  readonly change: object;
  readonly entity: string;
  readonly id: string; // parse-once-exempt: postMessage wire boundary
  /** The store has it: a window read from now on takes it into account. */
  isStored: boolean;
  readonly table: string;
}

/** One subscription to a declared projection. */
interface OpenWindow {
  count: number;
  readonly declared: OptimisticProjection<unknown>;
  /** Until its first rows: the writes made before it was opened, which the worker may not name. */
  earlier: ReadonlyArray<Write>;
  /** The worker's rows, by position. */
  rows: Map<number, unknown>;
  /** What the page was given for each. */
  shown: Map<number, unknown>;
  writes: ReadonlyArray<Write>;
}

/** The application's part. A mistake in it must not cost the page an event of the worker. */
function ask<T>({ name }: OptimisticProjection<unknown>, run: () => T, otherwise: T): T {
  try {
    return run();
  } catch (error) {
    console.error('[store] the optimistic rows of %s failed:', name, error);
    return otherwise;
  }
}

/** The entity a row shows; none for a removed row and for one that names none. */
function entityOf({ declared }: OpenWindow, row: unknown): string | undefined {
  if (row === null) return undefined;
  const key = ask(declared, () => declared.optimistic.key(row), null);
  return key === null ? undefined : idKey(String(key));
}

/** The worker's `row` with the unanswered writes to its entity applied. */
function withWrites(window: OpenWindow, row: unknown): unknown {
  const { declared, writes } = window;
  if (writes.length === 0) return row;
  const entity = entityOf(window, row);
  const own = writes.filter((write) => write.entity === entity);
  return ask(
    declared,
    () => own.reduce((shown, { change }) => declared.optimistic.apply(shown, change), row),
    row
  );
}

function positionsOf(window: OpenWindow, entities: ReadonlySet<string>): number[] {
  if (entities.size === 0) return [];
  return [...window.rows].flatMap(([pos, row]) => {
    const entity = entityOf(window, row);
    return entity !== undefined && entities.has(entity) ? [pos] : [];
  });
}

/** Works the rows at `positions` out again and gives those that differ from what the page has. */
function redraw(window: OpenWindow, positions: Iterable<number>): RowPatch<unknown>[] {
  const changes: RowPatch<unknown>[] = [];
  for (const pos of positions) {
    const row = withWrites(window, window.rows.get(pos));
    if (row === window.shown.get(pos)) continue;
    window.shown.set(pos, row);
    changes.push({ pos, row });
  }
  return changes;
}

/** `event` with the rows the page shows for it; none when it changes nothing there. */
function received(
  window: OpenWindow,
  event: Extract<StoreEvent, { kind: 'delta' }>
): StoreEvent | undefined {
  const { delta, writes = [] } = event;
  const answered = window.writes.filter(
    (write) => writes.includes(write.id) || (write.isStored && window.earlier.includes(write))
  );
  window.earlier = [];
  if (answered.length > 0) {
    window.writes = window.writes.filter((write) => !answered.includes(write));
  }

  if (delta?.kind === 'reset' || delta?.kind === 'window') {
    const { rows, start } = delta.kind === 'reset' ? delta.result : delta;
    const shown = rows.map((row) => withWrites(window, row));
    window.rows = new Map(rows.map((row, index) => [start + index, row]));
    window.shown = new Map(shown.map((row, index) => [start + index, row]));
    if (delta.kind === 'window') return { ...event, delta: { ...delta, rows: shown } };
    window.count = delta.result.count;
    return { ...event, delta: { ...delta, result: { ...delta.result, rows: shown } } };
  }

  const stale = new Set(positionsOf(window, new Set(answered.map((write) => write.entity))));
  if (delta?.kind === 'patch') {
    for (const { pos, row } of delta.changes) {
      window.rows.set(pos, row);
      stale.add(pos);
    }
  }
  if (delta !== undefined) window.count = delta.count;
  const changes = redraw(window, stale);
  if (delta === undefined && changes.length === 0) return undefined;
  return { ...event, delta: { changes, count: window.count, kind: 'patch' } };
}

/**
 * The write as the store keeps it; none for one it will refuse, which its `emit` then tells, and none for a
 * delete, which changes no row: the worker takes the row out of the window.
 */
function writeOf(spec: WireNewIntent, numbered: ReadonlySet<string>): Write | undefined {
  const { change, entityTable, id, op } = spec;
  if (op === 'delete') return undefined;
  try {
    const entityId = numbered.has(entityTable) ? integerId(spec.entityId) : spec.entityId;
    return {
      // A copy as `postMessage` makes it, then as the coordinator does.
      change: jsonChange(asEntityId(entityId), structuredClone(change)),
      entity: idKey(entityId),
      id,
      isStored: false,
      table: entityTable,
    };
  } catch {
    return undefined;
  }
}

function overlay(
  worker: WorkerLike,
  projections: ReadonlyArray<OptimisticProjection<unknown>>,
  frame: (flush: () => void) => void
) {
  const declared = new Map(projections.map((it) => [it.name, it]));
  const tables = new Set(projections.map((it) => it.optimistic.table));
  const windows = new Map<string, OpenWindow>();
  /** The tables with integer ids, known from the boot on. */
  let numbered: ReadonlySet<string> = new Set();
  /** The writes the store has not confirmed yet, which a new subscription takes over. */
  const unconfirmed = new Map<string, Write>();
  /** The handle's flush of each subscription that waits for a frame. */
  const waiting = new Map<string, () => void>();
  /** The subscription whose `delta` the handle is being given, until it schedules the flush for it. */
  let delivering: string | undefined; // parse-once-exempt: worker-protocol sub id

  /** Gives `event` to the handle. */
  function deliver(event: StoreEvent): void {
    delivering = event.kind === 'delta' ? event.subscriptionId : undefined;
    try {
      page.onmessage?.({ data: event });
    } finally {
      delivering = undefined;
    }
  }

  /** Shows the rows of `entity` in `window` again, before the next paint. */
  function show(
    subscriptionId: string, // parse-once-exempt: worker-protocol sub id
    window: OpenWindow,
    entity: string
  ): void {
    const changes = redraw(window, positionsOf(window, new Set([entity])));
    if (changes.length === 0) return;
    const delta = { changes, count: window.count, kind: 'patch' } as const;
    deliver({ delta, kind: 'delta', subscriptionId });
    // Not in the next frame, which is too late for a write made in a frame's own callback. A microtask
    // runs before the paint in either case, and after the caller of `emit` is done. What else waits for the
    // frame, another subscription or a `setWindow`, goes on waiting.
    const flush = waiting.get(subscriptionId);
    if (flush !== undefined) queueMicrotask(flush);
  }

  /** Stops applying a write the store did not take. */
  function forget(id: string): void {
    unconfirmed.delete(id);
    for (const [subscriptionId, window] of windows) {
      const write = window.writes.find((it) => it.id === id);
      if (write === undefined) continue;
      window.writes = window.writes.filter((it) => it.id !== id);
      show(subscriptionId, window, write.entity);
    }
  }

  function postWrite(message: Parameters<WorkerLike['postMessage']>[0], write: Write): void {
    // Noted before it is posted: a worker may answer inside the post.
    unconfirmed.set(write.id, write);
    const shownIn = [...windows].filter(([, it]) => it.declared.optimistic.table === write.table);
    for (const [, window] of shownIn) window.writes = [...window.writes, write];
    try {
      worker.postMessage(message);
    } catch (error) {
      forget(write.id);
      throw error;
    }
    for (const [subscriptionId, window] of shownIn) show(subscriptionId, window, write.entity);
  }

  const page: WorkerLike = {
    onerror: null,
    onmessage: null,
    postMessage(message) {
      if (message.kind === 'emit' && tables.has(message.spec.entityTable)) {
        const write = writeOf(message.spec, numbered);
        if (write !== undefined) {
          postWrite(message, write);
          return;
        }
      } else if (message.kind === 'boot') {
        // The functions stay here: the worker checks the names and the tables against its own.
        const optimistic = projections.map(({ name, optimistic: { table } }) => ({ name, table }));
        worker.postMessage({ ...message, optimistic });
        return;
      } else if (message.kind === 'subscribe') {
        const projection = declared.get(message.projection);
        if (projection !== undefined) {
          const earlier = [...unconfirmed.values()].filter(
            (it) => it.table === projection.optimistic.table
          );
          windows.set(message.subscriptionId, {
            count: 0,
            declared: projection,
            earlier,
            rows: new Map(),
            shown: new Map(),
            writes: earlier,
          });
        }
      } else if (message.kind === 'unsubscribe') windows.delete(message.subscriptionId);
      worker.postMessage(message);
    },
    terminate: () => worker.terminate(),
  };

  worker.onerror = (event) => page.onerror?.(event);
  worker.onmessage = ({ data }) => {
    let event: StoreEvent | undefined = data;
    if (event.kind === 'ready') numbered = new Set(event.integerIdTables);
    else if (event.kind === 'emitted') {
      const write = unconfirmed.get(event.intentId);
      if (write !== undefined) write.isStored = true;
      unconfirmed.delete(event.intentId);
    } else if (event.kind === 'delta') {
      const window = windows.get(event.subscriptionId);
      if (window !== undefined) event = received(window, event);
    }
    if (event !== undefined) deliver(event);
  };

  return {
    forget,
    schedule(flush: () => void): void {
      const subscriptionId = delivering;
      delivering = undefined; // what the application asks for in that flush is not part of it
      if (subscriptionId === undefined) {
        frame(flush);
        return;
      }
      const run = (): void => {
        if (waiting.get(subscriptionId) !== run) return; // run already, or replaced
        waiting.delete(subscriptionId);
        flush();
      };
      waiting.set(subscriptionId, run);
      frame(run);
    },
    worker: page,
  };
}

/**
 * {@link createSyncedStore} for a page that shows its own writes at once. `emit` applies the change to the
 * rows of the projections in `optimistic` before the next paint, whether or not the store worker is busy.
 * The rows are the worker's again as soon as it has read the write, and also when `emit` rejects.
 *
 * It changes rows that a subscription already shows. A row that the write creates, moves, adds to a filter
 * or deletes does so when the worker answers, which does not wait for the server. Projections not in
 * `optimistic` behave as with `createSyncedStore`.
 *
 * The store core has to name the writes a `delta` contains, as `createStoreCore` does. Rejects with
 * `ClientSchemaError` when `optimistic` has a name twice, or when the worker's projection of a name is
 * missing, has no `optimistic` or has it for another table: a refused write could otherwise stay on the page.
 */
export async function createOptimisticStore<Table extends string = never>(
  options: OptimisticStoreOptions
): Promise<StoreHandle<Table>> {
  const { optimistic, worker, ...rest } = options;
  const names = optimistic.map((it) => it.name);
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated !== undefined) {
    worker.terminate(); // as for any boot that fails
    throw new ClientSchemaError(`[store] \`optimistic\` has the projection ${repeated} twice`);
  }
  const { forget, ...between } = overlay(worker, optimistic, options.schedule ?? nextFrame);
  const store = await createSyncedStore<Table>({ ...rest, ...between });
  return {
    ...store,
    emit(spec) {
      const stored = store.emit(spec);
      stored.catch(() => forget(spec.id));
      return stored;
    },
  };
}
