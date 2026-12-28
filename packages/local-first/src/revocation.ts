// The record of a revocation under way, in `statebloom_meta`: what is revoked, and the table map it
// was asked with. It is stored before anything is deleted, and goes in the transaction that deletes
// the data. A store that stopped in between, or whose deletion failed, still holds it, and the next
// boot finishes the revocation before it changes a table, reads a row or sends a write
// (`schema-loader.ts`, `bootCoordinator`).
//
// The map is the record's own because the next boot may be a newer version of the application, whose
// tables and columns are other ones. A record has no time and does not expire. A takeover and a wipe
// drop it with the table it is in.
import type { ProjectId, WorkspaceId } from '@statebloom/core';
import type { PgliteEngine, PgliteTransaction } from './engine.js';
import {
  deleteProject,
  deleteWorkspace,
  probeProject,
  probeWorkspace,
  type EvictedWrites,
  type EvictProjectScopedTables,
  type EvictScopedTables,
} from './evict.js';
import { idKey } from './id-key.js';
import { tableExists } from './store-meta.js';

export interface ProjectRevocation {
  readonly kind: 'project';
  readonly projectId: ProjectId;
  readonly scopedTables: EvictProjectScopedTables;
}

export interface WorkspaceRevocation {
  /** The tables of the schema the store was booted with. */
  readonly defined: ReadonlyArray<string>;
  readonly kind: 'workspace';
  readonly scopedTables: EvictScopedTables;
  readonly workspaceId: WorkspaceId;
}

/** A revocation that a boot found interrupted, and finished. */
export type FinishedRevocation =
  | { readonly kind: 'project'; readonly projectId: ProjectId }
  | {
      /**
       * False when the store holds a table that no known schema version defines, which was kept and
       * may have data of the workspace: see `RevokeWorkspaceError`, `'unknown-table'`.
       */
      readonly complete: boolean;
      readonly kind: 'workspace';
      readonly workspaceId: WorkspaceId;
    };

export interface FinishedRevocations {
  /** `EvictedWrites.namesProject` of each project among them. */
  readonly namesProject: ReadonlyArray<EvictedWrites['namesProject']>;
  readonly revoked: ReadonlyArray<FinishedRevocation>;
}

const PROJECT_KEY = 'revoked:project:';
const WORKSPACE_KEY = 'revoked:workspace';

const keyOf = (revocation: ProjectRevocation | WorkspaceRevocation): string =>
  revocation.kind === 'workspace' ? WORKSPACE_KEY : `${PROJECT_KEY}${idKey(revocation.projectId)}`;

/**
 * Store the record of `revocation`. Rejects and stores nothing when its table map does not fit the
 * store: no later boot could finish it, and each would fail on it.
 */
export async function recordRevocation(
  engine: PgliteEngine,
  revocation: ProjectRevocation | WorkspaceRevocation
): Promise<void> {
  await engine.transaction(async (tx) => {
    if (revocation.kind === 'workspace') await probeWorkspace(tx, revocation.scopedTables);
    else await probeProject(tx, revocation.projectId, revocation.scopedTables);
    await tx.query(
      `INSERT INTO statebloom_meta (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [keyOf(revocation), JSON.stringify(revocation)]
    );
  });
}

/** Delete the project's data and its record, in one transaction. */
export function finishProject(
  engine: PgliteEngine,
  revocation: ProjectRevocation
): Promise<EvictedWrites> {
  return engine.transaction(async (tx) => {
    const evicted = await deleteProject(tx, revocation.projectId, revocation.scopedTables);
    await tx.query('DELETE FROM statebloom_meta WHERE key = $1', [keyOf(revocation)]);
    return evicted;
  });
}

/** Finish every revocation the store has a record of, and delete the records. */
export async function finishRevocations(tx: PgliteTransaction): Promise<FinishedRevocations> {
  const namesProject: Array<EvictedWrites['namesProject']> = [];
  const revoked: FinishedRevocation[] = [];
  if (!(await tableExists(tx, 'statebloom_meta'))) return { namesProject, revoked };
  // The workspace last: its revocation drops tables that the map of a project may name.
  const { rows } = await tx.query<{ value: string }>(
    `SELECT value FROM statebloom_meta WHERE starts_with(key, 'revoked:')
     ORDER BY key = '${WORKSPACE_KEY}', key`
  );
  for (const { value } of rows) {
    const record = JSON.parse(value) as ProjectRevocation | WorkspaceRevocation;
    if (record.kind === 'project') {
      const { projectId, scopedTables } = record;
      namesProject.push((await deleteProject(tx, projectId, scopedTables)).namesProject);
      revoked.push({ kind: 'project', projectId });
    } else {
      const { defined, scopedTables, workspaceId } = record;
      const complete = await deleteWorkspace(tx, workspaceId, defined, scopedTables);
      revoked.push({ complete, kind: 'workspace', workspaceId });
    }
  }
  if (rows.length > 0) {
    await tx.query(`DELETE FROM statebloom_meta WHERE starts_with(key, 'revoked:')`);
  }
  return { namesProject, revoked };
}
