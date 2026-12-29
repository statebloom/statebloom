// The store's rows in TanStack DB: one collection for each table, which holds the rows as a query should see
// them, the user's unsent writes included. The coordinator keeps the queue, the conflicts and the refusals,
// so TanStack's own optimistic mutations are not used: a collection is written through its sync interface.
import {
  createCollection,
  createLiveQueryCollection,
  type Collection,
  type InitialQueryBuilder,
  type QueryBuilder,
} from '@tanstack/db';
import type { EntityOverlayDescriptor, Intent } from '@statebloom/store';
import type { PgliteEngine } from '@statebloom/store/worker';
import { idKey } from '@statebloom/store/internal';
import { decodeColumn, type ColumnTypes } from '../codec';

export type Row = Record<string, unknown>;
export type StoredIntent = Omit<Intent<Row>, 'status'> & {
  readonly conflict?: { readonly revision: number; readonly value: unknown };
  readonly status: Intent<Row>['status'];
};

/** What the overlay of a table changes; the columns are those a query gives `optimisticEntity` in SQL. */
export interface Overlay {
  readonly columns: ReadonlyArray<string>;
  readonly descriptor: EntityOverlayDescriptor<string>;
}

/** What a deliberately broken version leaves out; see broken.test.ts. */
export interface Faults {
  readonly ignoresClears?: boolean;
  readonly ignoresDeletes?: boolean;
}

interface Table {
  readonly base: Map<string, Row>;
  readonly collection: Collection<Row, string>;
  /** The rows the collection holds, by id. */
  readonly published: Map<string, Row>;
  write: (changes: ReadonlyArray<{ key: string; next: Row | undefined }>) => void;
}

const byCodePoint = (a: string, b: string): number => {
  for (let at = 0; at < a.length && at < b.length; at += 1) {
    if (a[at] !== b[at]) return (a.codePointAt(at) ?? 0) - (b.codePointAt(at) ?? 0);
  }
  return a.length - b.length;
};

const isObject = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const same = (a: Row, b: Row): boolean => {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((it) => a[it] === b[it]);
};

export class TanStackEngine implements PgliteEngine {
  readonly intents = new Map<string, StoredIntent>();
  readonly tables = new Map<string, Table>();
  readonly #byEntity = new Map<string, Set<string>>();
  readonly #dirty = new Map<string, Set<string>>();
  readonly #live = new Map<string, Collection<Row, string | number>>();
  #tail: Promise<unknown> = Promise.resolve();
  #undo: Array<() => void> = [];

  constructor(
    readonly types: ColumnTypes,
    readonly overlays: Readonly<Record<string, Overlay>>,
    readonly faults: Faults = {}
  ) {
    for (const name of types.keys()) this.tables.set(name, this.#open(name));
  }

  #open(name: string): Table {
    let write: Table['write'] = () => {};
    const published = new Map<string, Row>();
    const collection = createCollection<Row, string>({
      // Postgres orders text by code point here. The default is the browser's locale.
      defaultStringCollation: { compare: byCodePoint, stringSort: 'custom' },
      gcTime: 0,
      getKey: (row) => String(row['id']),
      id: name,
      startSync: true,
      sync: {
        rowUpdateMode: 'full',
        sync({ begin, commit, markReady, write: put }) {
          write = (changes) => {
            begin();
            for (const { key, next } of changes) {
              if (next === undefined) put({ key, type: 'delete' });
              else put({ type: published.has(key) ? 'update' : 'insert', value: next });
            }
            commit();
          };
          markReady();
        },
      },
    });
    return { base: new Map(), collection, published, write: (changes) => write(changes) };
  }

  table(name: string): Table {
    const table = this.tables.get(name);
    if (table === undefined) throw new Error(`no table ${name}`);
    return table;
  }

  // ── What a transaction writes ────────────────────────────────────────────────────────────────────

  #touch(table: string, id: string): void {
    const ids = this.#dirty.get(table);
    if (ids === undefined) this.#dirty.set(table, new Set([id]));
    else ids.add(id);
  }

  setRow(table: string, id: string, row: Row | undefined): void {
    const { base } = this.table(table);
    const before = base.get(id);
    this.#undo.push(() => void (before === undefined ? base.delete(id) : base.set(id, before)));
    if (row === undefined) base.delete(id);
    else base.set(id, row);
    this.#touch(table, id);
  }

  setIntent(id: string, next: StoredIntent | undefined): void {
    const { intents } = this;
    const before = intents.get(id);
    this.#undo.push(() => this.#putIntent(id, before));
    this.#putIntent(id, next);
    const of = next ?? before;
    if (of !== undefined) this.#touch(of.entityTable, of.entityId);
  }

  #putIntent(id: string, next: StoredIntent | undefined): void {
    const before = this.intents.get(id);
    const of = next ?? before;
    if (of === undefined) return;
    const key = `${of.entityTable} ${of.entityId}`;
    const ids = this.#byEntity.get(key) ?? new Set();
    this.#byEntity.set(key, ids);
    if (next === undefined) {
      this.intents.delete(id);
      ids.delete(id);
      if (ids.size === 0) this.#byEntity.delete(key);
    } else {
      this.intents.set(id, next);
      ids.add(id);
    }
  }

  // ── The overlay ──────────────────────────────────────────────────────────────────────────────────

  /** The row a query sees: entity-overlay.ts for one entity. */
  #shown(name: string, id: string): Row | undefined {
    const base = this.table(name).base.get(id);
    const overlay = this.overlays[name];
    if (overlay === undefined) return base;
    const revision = overlay.descriptor.revisionColumn ?? 'revision';
    const active = [...(this.#byEntity.get(`${name} ${id}`) ?? [])]
      .flatMap((it) => this.intents.get(it) ?? [])
      .filter(
        ({ serverRevision, status }) =>
          status === 'queued' ||
          status === 'pending' ||
          (status === 'confirmed' &&
            (base === undefined ||
              (serverRevision !== undefined && Number(base[revision]) < serverRevision)))
      )
      .sort(
        (a, b) =>
          a.ts - b.ts ||
          Number(b.op === 'create') - Number(a.op === 'create') ||
          (a.id < b.id ? -1 : 1)
      );
    if (this.faults.ignoresDeletes !== true && active.some((it) => it.op === 'delete')) {
      return undefined;
    }
    const create = active.findLast((it) => it.op === 'create')?.change;
    if (base === undefined && create === undefined) return undefined;
    const row: Row =
      base === undefined
        ? {
            ...Object.fromEntries(
              [...(this.types.get(name) ?? [])].map(([column, { type: _ }]) => [
                column,
                this.#decoded(name, column, create?.[column]),
              ])
            ),
            id,
            deleted_at: null,
          }
        : { ...base };
    for (const { change } of active) {
      if (!isObject(change)) continue;
      for (const column of overlay.columns) {
        if (!Object.hasOwn(change, column)) continue;
        if (this.faults.ignoresClears === true && change[column] === null) continue;
        row[column] = this.#decoded(name, column, change[column]);
      }
    }
    row['optimistic'] = active.length > 0;
    return row;
  }

  /** A value of a write: of the column's type, and without its NOT NULL, as in the overlay's SQL. */
  #decoded(table: string, column: string, value: unknown): unknown {
    return value === null || value === undefined
      ? null
      : decodeColumn(this.types, table, column, value);
  }

  #publish(): void {
    for (const [name, ids] of this.#dirty) {
      const { published, write } = this.table(name);
      const changes = [...ids].flatMap((key) => {
        const next = this.#shown(name, key);
        const before = published.get(key);
        if (next === undefined ? before === undefined : before && same(before, next)) return [];
        return [{ key, next }];
      });
      if (changes.length === 0) continue;
      write(changes);
      for (const { key, next } of changes) {
        if (next === undefined) published.delete(key);
        else published.set(key, next);
      }
    }
    this.#dirty.clear();
  }

  // ── PgliteEngine ─────────────────────────────────────────────────────────────────────────────────

  #inTurn<T>(run: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(run);
    this.#tail = result.catch(() => {});
    return result;
  }

  /** TanStack's own transactions are for optimistic writes, so the undo is this class's. */
  transaction<T>(fn: (tx: PgliteEngine) => Promise<T>): Promise<T> {
    return this.#inTurn(async () => {
      try {
        const result = await fn(this);
        this.#publish();
        return result;
      } catch (error) {
        for (const undo of this.#undo.reverse()) undo();
        this.#dirty.clear();
        throw error;
      } finally {
        this.#undo = [];
      }
    });
  }

  /** The live query `key`, made at its first read and kept up to date from then on. */
  async live(
    key: string,
    build: (q: InitialQueryBuilder) => QueryBuilder<never>
  ): Promise<ReadonlyArray<Row>> {
    let query = this.#live.get(key);
    if (query === undefined) {
      query = createLiveQueryCollection({
        gcTime: 0,
        query: build as never,
        startSync: true,
      }) as unknown as Collection<Row, string | number>;
      this.#live.set(key, query);
    }
    return this.#inTurn(async () => {
      await query.preload();
      return rowsOf(query);
    });
  }

  close(): Promise<void> {
    return this.#inTurn(async () => {
      for (const it of this.#live.values()) await it.cleanup();
      for (const { collection } of this.tables.values()) await collection.cleanup();
    });
  }

  exec(): Promise<void> {
    return Promise.reject(new Error('TanStack DB runs no SQL'));
  }

  query(): Promise<never> {
    return Promise.reject(new Error('TanStack DB runs no SQL'));
  }

  /** The rows of `table` whose `column` is the id `key`, an `idKey`. */
  rowsWith(table: string, column: string, key: string): ReadonlyArray<Row> {
    return [...this.table(table).base.values()].filter(
      (row) => row[column] !== null && idKey(String(row[column])) === key
    );
  }
}

/** The rows of a result without TanStack's own properties, `$key` for example. */
export function rowsOf(query: { readonly toArray: ReadonlyArray<Row> }): ReadonlyArray<Row> {
  return query.toArray.map((row) =>
    Object.fromEntries(Object.entries(row).filter(([name]) => !name.startsWith('$')))
  );
}
