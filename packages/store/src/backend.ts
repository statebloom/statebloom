// Spike for #1019, never merged: what a store core asks of its engine besides `PgliteEngine`. Without one the
// store runs on PGlite, as before. `examples/engine-spike` gives one for SQLite and one for TanStack DB.
import type { ProjectId, WorkspaceId } from '@statebloom/core';
import type { PgliteEngine, PgliteTransaction } from './engine.js';
import type { EvictedWrites, EvictProjectScopedTables, EvictScopedTables } from './evict.js';
import type { IntentPersistence } from './intent/store.js';
import type { ClientSchema, EntityTables } from './schema-loader.js';
import type { BaseTableSinkEntry } from './sync/base-table-sink.js';
import type { ChunkedSyncSink } from './sync/sync-source.js';

export interface StoreBackend {
  deleteProject(
    tx: PgliteTransaction,
    projectId: ProjectId,
    scopedTables: EvictProjectScopedTables
  ): Promise<EvictedWrites>;
  deleteWorkspace(
    tx: PgliteTransaction,
    workspaceId: WorkspaceId,
    scopedTables: EvictScopedTables
  ): Promise<void>;
  loadSchema(engine: PgliteEngine, schema: ClientSchema): Promise<void>;
  persistence<V extends object>(
    engine: PgliteEngine,
    workspaceId: WorkspaceId,
    entities: EntityTables
  ): IntentPersistence<V>;
  sink(engine: PgliteEngine, entries: ReadonlyArray<BaseTableSinkEntry>): ChunkedSyncSink;
}
