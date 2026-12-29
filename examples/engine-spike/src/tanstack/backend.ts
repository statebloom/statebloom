// What the library adds to run on TanStack DB: everything SQL did for it. The sync sink's rules, the log of
// the writes, the overlay (engine.ts) and an eviction (evict.ts) are JavaScript over the engine's maps.
import type {
  ChunkedSyncSink,
  ClientSchema,
  IntentPersistence,
  RowChange,
} from '@statebloom/store';
import { entityIdColumn, unknownTable, type StoreBackend } from '@statebloom/store/internal';
import type { PgliteEngine } from '@statebloom/store/worker';
import { columnTypes, decodeColumn } from '../codec';
import { TanStackEngine, type Faults, type Overlay, type Row, type StoredIntent } from './engine';
import { deleteProject, deleteWorkspace } from './evict';

const own = (engine: unknown): TanStackEngine => engine as TanStackEngine;

function createSink(engine: TanStackEngine, tables: ReadonlyMap<string, ReadonlyArray<string>>) {
  function apply(table: string, changes: ReadonlyArray<RowChange>): void {
    const columns = tables.get(table);
    if (columns === undefined) throw new Error(`[sink] no entry for table "${table}"`);
    const { base } = engine.table(table);
    const decode = (column: string, value: unknown) =>
      decodeColumn(engine.types, table, column, value);
    for (const change of changes) {
      if (change.op !== 'upsert') continue;
      const revision = change.row['revision'];
      if (typeof revision !== 'number' || !(revision >= 1) || !Number.isFinite(revision)) {
        throw new Error(`[sink] an upsert for "${table}" has no revision of 1 or more`);
      }
    }
    for (const change of changes) {
      if (change.op === 'reset') for (const id of [...base.keys()]) engine.setRow(table, id, undefined);
      if (change.op === 'delete') engine.setRow(table, String(decode('id', change.key['id'])), undefined);
      if (change.op !== 'upsert') continue;
      const row: Row = Object.fromEntries(
        columns.map((column) => [column, decode(column, change.row[column])])
      );
      const id = String(row['id']);
      const stored = base.get(id);
      if (stored !== undefined && Number(stored['revision']) > Number(row['revision'])) continue;
      engine.setRow(table, id, row);
    }
  }
  const sink: ChunkedSyncSink = {
    applyChanges: (table, changes, betweenChunks) =>
      sink.applyInChunks(table, changes, (chunk) => chunk.store(), betweenChunks),
    applyChangesWith: (table, changes, also) =>
      engine.transaction(async (tx) => {
        apply(table, changes);
        await also(tx);
      }),
    // One chunk: writing maps is not what a large batch waits for.
    applyInChunks: (table, changes, run) =>
      run({
        adopts: changes,
        store: (also) => sink.applyChangesWith(table, changes, also ?? (async () => {})),
      }),
  };
  return sink;
}

export function tanstackBackend(
  schema: ClientSchema,
  overlays: Readonly<Record<string, Overlay>>,
  faults?: Faults
): { backend: StoreBackend; openEngine: () => Promise<PgliteEngine> } {
  const types = columnTypes(schema);
  return {
    backend: {
      deleteProject: (tx, ...rest) => deleteProject(own(tx), ...rest),
      deleteWorkspace: async (tx, ...rest) => deleteWorkspace(own(tx), ...rest),
      loadSchema: async () => {}, // the tables are made with the engine
      persistence<V extends object>(
        ...[engine, , entities]: Parameters<StoreBackend['persistence']>
      ): IntentPersistence<V> {
        const store = own(engine);
        return {
          async write(changes, tx) {
            const apply = async (): Promise<void> => {
              for (const change of changes) {
                if (change.op === 'insert') {
                  const { entityId, entityTable } = change.intent;
                  const idColumn = entityIdColumn(entities, entityTable);
                  if (idColumn === undefined) throw unknownTable(entityTable);
                  store.setIntent(change.intent.id, {
                    ...(change.intent as unknown as StoredIntent),
                    entityId: String(
                      decodeColumn(types, entityTable, idColumn, entityId)
                    ) as StoredIntent['entityId'],
                  });
                  continue;
                }
                for (const id of change.ids) {
                  const stored = store.intents.get(id);
                  if (stored === undefined) continue;
                  store.setIntent(id, change.op === 'remove' ? undefined : { ...stored, ...change.set });
                }
              }
            };
            await (tx === undefined ? store.transaction(apply) : apply());
          },
        };
      },
      sink: (engine, entries) =>
        createSink(
          own(engine),
          new Map(entries.map((it) => [it.table, ['id', 'revision', ...it.columns]]))
        ),
    },
    openEngine: async () => new TanStackEngine(types, overlays, faults),
  };
}
