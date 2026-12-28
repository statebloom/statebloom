// What a store core runs when access was withdrawn: `revokeWorkspace` and `evictProject`. Each stores a
// record of the revocation (`revocation.ts`), then deletes the data and the record in one transaction
// (`evict.ts`), then drops it from the coordinator's memory.
import type { ProjectId, WorkspaceId } from '@statebloom/core';
import type { PgliteEngine } from './engine.js';
import type { EvictProjectScopedTables, EvictScopedTables } from './evict.js';
import { idKey } from './id-key.js';
import { internalsOf, type WritePathCoordinator } from './intent/coordinator.js';
import {
  finishProject,
  finishRevocations,
  recordRevocation,
  type ProjectRevocation,
} from './revocation.js';
import { definedTables, type ClientSchema } from './schema-loader.js';

export interface EvictProjectOptions<V extends object> {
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
 * A record of the revocation is stored first. Then one transaction deletes the project's rows, every
 * intent for its entities, queued and unsent writes included, every conflict and quarantined intent not
 * known to be another project's, and the record (`deleteProject` says how each is found). Once it is
 * stored, the coordinator drops all of it from memory: none of those writes is sent, overlays or is
 * listed as a conflict or a reject, and a flush parked on a submit of one of them drops the server's
 * answer and goes on with the other writes. A write of another entity that was sent before this and is
 * answered after it with a conflict whose row names the project is stored and listed as a plain reject,
 * without that row.
 *
 * Resolves when nothing of that is left in storage. A rejection leaves everything as it was, in the
 * store and in memory, and once the record is stored the next boot finishes the revocation before it
 * reads or sends anything. Asking again is safe. It rejects and records nothing when `scopedTables`
 * names a table or a column the store does not have.
 *
 * The host stops the project's sync feed first: a batch applied after this writes its rows again.
 */
export async function evictProject<V extends object>(
  options: EvictProjectOptions<V>
): Promise<void> {
  const { coordinator, engine, projectId, scopedTables } = options;
  const revocation: ProjectRevocation = { kind: 'project', projectId, scopedTables };
  await recordRevocation(engine, revocation);
  await internalsOf(coordinator).evict(() => finishProject(engine, revocation));
}

/**
 * Why {@link revokeWorkspace} rejected:
 * - `'other-workspace'`: the id is not that of the workspace the coordinator serves. Nothing was
 *   deleted or recorded.
 * - `'unlisted-table'`: the schema defines a table that `scopedTables` does not list, so its rows
 *   would have stayed unnoticed. Nothing was deleted or recorded.
 * - `'unknown-table'`: everything known was deleted, but the store predates the table inventory and
 *   holds a table nothing accounts for, which was kept. Only `wipe()` is sure to remove it. The record
 *   is gone: a boot could do no more.
 */
export type RevokeWorkspaceFailure = 'other-workspace' | 'unknown-table' | 'unlisted-table';

/** The rejection of {@link revokeWorkspace}; `failure` tells what was deleted. */
export class RevokeWorkspaceError extends Error {
  readonly failure: RevokeWorkspaceFailure;

  constructor(failure: RevokeWorkspaceFailure, message: string) {
    super(message);
    this.name = 'RevokeWorkspaceError';
    this.failure = failure;
  }
}

export interface RevokeWorkspaceOptions<V extends object> {
  /** The coordinator `bootCoordinator` returned for this store. */
  coordinator: WritePathCoordinator<V>;
  engine: PgliteEngine;
  /** The schema the store was booted with. */
  schema: ClientSchema;
  /**
   * Every table `schema` defines. One it does not define may be listed too: its rows are deleted as
   * well, and it is skipped where the store does not have it.
   */
  scopedTables: EvictScopedTables;
  /** The workspace the user lost access to, in any spelling Postgres reads when it is a UUID. */
  workspaceId: WorkspaceId;
}

/**
 * Delete a workspace the user lost access to: what a store core runs for an `evict` request with
 * `reason` `'revoked'`. A record of the revocation is stored first. Then one transaction deletes the
 * workspace's intents, unsent writes included, the whole intent quarantine, its rows in every table
 * `scopedTables` gives a column for, and the record, and drops every table an earlier schema version
 * defined and `schema` does not. Once it is stored, the coordinator drops all it holds in memory, so
 * nothing of the workspace overlays, is listed or is sent any more, and the answer to a write on the
 * wire is dropped.
 *
 * Resolves when nothing of that is left in storage. A failure or an interruption (a closed tab, a killed
 * worker) before the commit leaves the data as it was, in the store and in memory, and once the record
 * is stored the next boot finishes the revocation before it reads or sends anything. Asking again is
 * safe. Rejects with {@link RevokeWorkspaceError} for a mistake in the options and for a table it cannot
 * account for.
 *
 * The engine stays open, and the deleted rows' bytes stay in its data directory.
 */
export async function revokeWorkspace<V extends object>(
  options: RevokeWorkspaceOptions<V>
): Promise<void> {
  const { coordinator, engine, schema, scopedTables, workspaceId } = options;
  const served = internalsOf(coordinator);
  if (idKey(served.workspaceId) !== idKey(workspaceId)) {
    throw new RevokeWorkspaceError(
      'other-workspace',
      '[store] the store does not hold the workspace to revoke'
    );
  }
  const defined = definedTables(schema);
  const unlisted = defined.filter((table) => !Object.hasOwn(scopedTables, table));
  if (unlisted.length > 0) {
    throw new RevokeWorkspaceError(
      'unlisted-table',
      `[store] scopedTables does not list ${unlisted.join(', ')}: name the column with the ` +
        'workspace id, or null for a table that is not scoped to the workspace'
    );
  }
  await recordRevocation(engine, { defined, kind: 'workspace', scopedTables, workspaceId });
  const { revoked } = await served.discard(() => engine.transaction(finishRevocations));
  if (revoked.some((it) => it.kind === 'workspace' && !it.complete)) {
    throw new RevokeWorkspaceError(
      'unknown-table',
      '[store] the workspace was revoked, but the store holds a table that no known schema version ' +
        'defines and that may have data of it: call wipe()'
    );
  }
}
