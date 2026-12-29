// What a store core runs when access was withdrawn: `revokeWorkspace` and `evictProject`. Each deletes the
// data in one transaction (`evict.ts`), then drops it from the coordinator's memory.
import type { ProjectId, WorkspaceId } from '@statebloom/core';
import type { StoreBackend } from './backend.js';
import type { PgliteEngine } from './engine.js';
import {
  deleteProject,
  deleteWorkspace,
  type EvictProjectScopedTables,
  type EvictScopedTables,
} from './evict.js';
import { idKey } from './id-key.js';
import { internalsOf, type WritePathCoordinator } from './intent/coordinator.js';
import { definedTables, type ClientSchema } from './schema-loader.js';

export interface EvictProjectOptions<V extends object> {
  backend?: StoreBackend;
  /** The coordinator `bootCoordinator` returned for this store. */
  coordinator: WritePathCoordinator<V>;
  engine: PgliteEngine;
  /** The project the user lost access to, in any spelling Postgres reads when it is a UUID. */
  projectId: ProjectId;
  /** How the rows of each project-scoped table are found; see `ProjectScopedResolution`. */
  scopedTables: EvictProjectScopedTables;
}

/**
 * Delete a project the user lost access to, leaving the rest of the workspace in place: what a store
 * core runs for an `evict-project` request. The narrow sibling of {@link revokeWorkspace}.
 *
 * One transaction deletes the project's rows, every intent for its entities, queued and unsent writes
 * included, and every conflict not known to be another project's (`deleteProject` says how each is found).
 * Once it is stored, the coordinator drops all of it from memory: none of those writes is sent, overlays
 * or is listed as a conflict or a reject, and a flush parked on a submit of one of them drops the server's
 * answer and goes on with the other writes. A write of another entity that was sent before this and is
 * answered after it with a conflict whose row names the project is stored and listed as a plain reject,
 * without that row.
 *
 * A rejection leaves everything as it was, in the store and in memory, and asking again is safe. It
 * rejects when `scopedTables` names a table or a column the store does not have.
 *
 * The host stops the project's sync feed first: a batch applied after this writes its rows again. Then it
 * starts the feed of the rest again, from a snapshot: a dependent row whose pivot is not here goes too, and it
 * can be another project's. A table that lost such rows refuses every batch until one with a `reset`.
 */
export async function evictProject<V extends object>(
  options: EvictProjectOptions<V>
): Promise<void> {
  const { backend, coordinator, engine, projectId, scopedTables } = options;
  await internalsOf(coordinator).evict(() =>
    engine.transaction((tx) =>
      (backend?.deleteProject ?? deleteProject)(tx, projectId, scopedTables)
    )
  );
}

/**
 * Why {@link revokeWorkspace} rejected before it deleted anything:
 * - `'other-workspace'`: the id is not that of the workspace the coordinator serves.
 * - `'unlisted-table'`: the schema defines a table that `scopedTables` does not list, so its rows
 *   would have stayed unnoticed.
 */
export type RevokeWorkspaceFailure = 'other-workspace' | 'unlisted-table';

/** The rejection of {@link revokeWorkspace} for a mistake in its options. */
export class RevokeWorkspaceError extends Error {
  readonly failure: RevokeWorkspaceFailure;

  constructor(failure: RevokeWorkspaceFailure, message: string) {
    super(message);
    this.name = 'RevokeWorkspaceError';
    this.failure = failure;
  }
}

export interface RevokeWorkspaceOptions<V extends object> {
  backend?: StoreBackend;
  /** The coordinator `bootCoordinator` returned for this store. */
  coordinator: WritePathCoordinator<V>;
  engine: PgliteEngine;
  /** The schema the store was booted with. */
  schema: ClientSchema;
  /** Every table `schema` defines. */
  scopedTables: EvictScopedTables;
  /** The workspace the user lost access to, in any spelling Postgres reads when it is a UUID. */
  workspaceId: WorkspaceId;
}

/**
 * Delete a workspace the user lost access to: what a store core runs for an `evict` request. One
 * transaction deletes the workspace's intents, unsent writes and conflicts included, and its rows in every
 * table `scopedTables` gives a column for. Once it is stored, the coordinator drops all it holds in memory,
 * so nothing of the workspace overlays, is listed or is sent any more, and the answer to a write on the
 * wire is dropped.
 *
 * A failure leaves the data as it was, in the store and in memory, and asking again is safe. Rejects with
 * {@link RevokeWorkspaceError} for a mistake in the options. The engine stays open.
 */
export async function revokeWorkspace<V extends object>(
  options: RevokeWorkspaceOptions<V>
): Promise<void> {
  const { backend, coordinator, engine, schema, scopedTables, workspaceId } = options;
  const served = internalsOf(coordinator);
  if (idKey(served.workspaceId) !== idKey(workspaceId)) {
    throw new RevokeWorkspaceError(
      'other-workspace',
      '[store] the store does not hold the workspace to revoke'
    );
  }
  const unlisted = definedTables(schema).filter((table) => !Object.hasOwn(scopedTables, table));
  if (unlisted.length > 0) {
    throw new RevokeWorkspaceError(
      'unlisted-table',
      `[store] scopedTables does not list ${unlisted.join(', ')}: name the column with the ` +
        'workspace id, or null for a table that is not scoped to the workspace'
    );
  }
  const kept = Object.keys(scopedTables).filter((table) => scopedTables[table] === null);
  await served.discard(
    () =>
      engine.transaction((tx) =>
        (backend?.deleteWorkspace ?? deleteWorkspace)(tx, workspaceId, scopedTables)
      ),
    new Set(kept)
  );
}
