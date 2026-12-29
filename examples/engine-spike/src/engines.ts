// The three versions of the store that are compared.
import { SCHEMA } from './schema';
import type { EngineVersion } from './harness/store';
import { createBaseTableSink, createPgliteIntentPersistence, loadSchema } from '@statebloom/store';
import { deleteProject, deleteWorkspace, openEngine } from '@statebloom/store/internal';
import { projections as pglite } from './pglite/projections';
import { sqliteBackend } from './sqlite/backend';
import { openSqlite } from './sqlite/engine';
import { projections as sqlite } from './sqlite/projections';
import { tanstackBackend } from './tanstack/backend';
import type { TanStackEngine } from './tanstack/engine';
import { fresh, OVERLAYS, projections as tanstack } from './tanstack/projections';

/** Small enough that a snapshot of a sequence is staged in several chunks. */
const chunkRows = 7;

export const PGLITE: EngineVersion = {
  backend: {
    deleteProject,
    deleteWorkspace,
    loadSchema,
    persistence: createPgliteIntentPersistence,
    sink: (engine, entries) => createBaseTableSink(engine, entries, { chunkRows }),
  },
  name: 'PGlite',
  openEngine: () => openEngine(),
  projections: pglite,
};

export const SQLITE: EngineVersion = {
  backend: sqliteBackend(SCHEMA, { chunkRows }),
  name: 'SQLite',
  openEngine: openSqlite,
  projections: sqlite,
};

export const TANSTACK: EngineVersion = {
  ...tanstackBackend(SCHEMA, OVERLAYS),
  fresh: (engine, name, params) => fresh(engine as unknown as TanStackEngine, name, params),
  name: 'TanStack DB',
  projections: tanstack,
};
