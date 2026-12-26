// Permission/eviction: on access change, scoped rows are deleted so a revoked workspace's data can
// never surface in a projection. The workspace id is always a bound param.
import { asEntityId, type EntityId, type ProjectId, type WorkspaceId } from '@statebloom/core';
import type { PgliteEngine, PgliteTransaction } from './engine.js';
import { purgeProjectQuarantine } from './evict-quarantine.js';
import { idKey, UUID_KEY } from './id-key.js';

/**
 * The eviction allowlist: each workspace-scoped table mapped to the column holding its workspace
 * id. Injected by the consumer so this generic kernel routine carries no app-specific table names.
 */
export type EvictScopedTables = Record<string, string>;

/**
 * Delete a workspace's rows from every table in `scopedTables`, in one transaction. The intent log
 * and the intent quarantine are not its concern: the write-path coordinator's `evictWorkspace` with
 * `'revoked'` deletes both.
 *
 * A failure or an interruption (a closed tab, a killed worker) rolls the whole eviction back, so
 * every row is still there and readable. Nothing records that it was under way and no boot resumes
 * it: the host must issue the eviction again until it resolves. Idempotent, so repeating it is safe.
 */
export async function evictWorkspace(
  engine: PgliteEngine,
  workspaceId: WorkspaceId,
  scopedTables: EvictScopedTables
): Promise<void> {
  await engine.transaction(async (tx) => {
    for (const [table, column] of Object.entries(scopedTables)) {
      await tx.query(`DELETE FROM "${table}" WHERE "${column}" = $1`, [workspaceId]);
    }
  });
}

/**
 * Project-granular eviction.
 *
 * `evictWorkspace`'s `Record<table, column>` does not generalise to project scope, for a structural
 * reason: in a project-scoped map, one table is the project itself (`id`), some tables carry a
 * project column, and others reach one only through another table (a comment through its task, for
 * example). So a project-scoped entry has to declare a resolution strategy; a column name is insufficient.
 *
 * The pivot table is declared per entry rather than hard-coded, for the same reason
 * `EvictScopedTables` is injected: this routine names no app table.
 */
export interface ProjectPivot {
  /** The pivot's own primary key, matched against the dependent table's foreign key. */
  readonly idColumn: string;
  /** The pivot's project column, the one `direct` resolution uses on the pivot itself. */
  readonly projectColumn: string;
  /** The table that carries the project column the dependent rows reach through. */
  readonly table: string;
}

/**
 * How one table's rows are identified as belonging to a project.
 *
 * - `self`: the table is the project; `idColumn` is its primary key.
 * - `direct`: the table carries the project column outright.
 * - `via-pivot`: the table carries a foreign key into `pivot`, which carries the project column.
 * - `pivot-endpoints`: an edge table with two foreign keys into `pivot`. Deleted when either
 *   endpoint resolves to the project, not only when both do: an edge is unusable once either side
 *   is unreachable. Anything narrower leaves the client holding an edge that names a row it can no
 *   longer see.
 *
 * Every `direct` and `via-pivot` entry names its entity key. The rows of a `self` table, and of a
 * `direct` or `via-pivot` table whose `idColumn` is a column name, are entities the intent log may
 * hold writes for, keyed by that column. A `direct` or `via-pivot` entry with `idColumn: null` is
 * still deleted but contributes no entities and no unsynced-create condition, and an edge table's
 * rows never do. The key is required rather than defaulted: a default of `'id'` fails the query on
 * a link table with no single id column (a `(task_id, user_id)` follower table, say) and rolls back
 * the whole eviction, and no default leaves the writes of an omitted entity table in the log after
 * a revocation. A create the server has not synced yet has no row, so its
 * project is read from its intent's `change` instead, which carries the full row under the same
 * column names, as the create overlay reads it.
 */
export type ProjectScopedResolution =
  | { readonly idColumn: string; readonly kind: 'self' }
  | { readonly column: string; readonly idColumn: string | null; readonly kind: 'direct' }
  | {
      readonly column: string;
      readonly idColumn: string | null;
      readonly kind: 'via-pivot';
      readonly pivot: ProjectPivot;
    }
  | {
      readonly columns: readonly [string, string];
      readonly kind: 'pivot-endpoints';
      readonly pivot: ProjectPivot;
    };

/** The project-scoped eviction allowlist, supplied by the consumer. */
export type EvictProjectScopedTables = Readonly<Record<string, ProjectScopedResolution>>;

/**
 * The tables an entry must read to identify its own rows. A table that is read cannot be deleted
 * until every entry reading it has been deleted first; see {@link projectEvictionOrder}.
 */
function readsTables(resolution: ProjectScopedResolution): ReadonlyArray<string> {
  switch (resolution.kind) {
    case 'self':
    case 'direct':
      return [];
    case 'via-pivot':
    case 'pivot-endpoints':
      return [resolution.pivot.table];
  }
}

/**
 * Delete order is load-bearing, so it is derived here rather than taken from the map's declaration
 * order.
 *
 * Entries that resolve through a pivot need the pivot's rows to identify their own. Delete the
 * pivot first and those dependent deletes match nothing, so the data stays: a silent partial
 * eviction, which on a confidentiality path is the worst failure mode because it looks exactly like
 * success.
 *
 * Taking the order from `Object.entries` would make correctness depend on where an entry happens to
 * be appended. Instead the order is computed from the read dependencies the map itself declares: a
 * table is eligible for deletion only once no remaining entry still reads it. An entry added
 * anywhere in the map is therefore ordered correctly by construction, and a resolution cycle throws
 * rather than silently under-deleting. Ties are broken alphabetically so the emitted order is
 * deterministic and testable.
 */
export function projectEvictionOrder(
  scopedTables: EvictProjectScopedTables
): ReadonlyArray<string> {
  const remaining = new Map(Object.entries(scopedTables));
  const ordered: Array<string> = [];
  while (remaining.size > 0) {
    const ready = [...remaining.keys()]
      .filter(
        (table) =>
          ![...remaining].some(
            ([other, resolution]) => other !== table && readsTables(resolution).includes(table)
          )
      )
      .sort();
    if (ready.length === 0) {
      throw new Error(
        `evictProject: the project-scoped table map has a resolution cycle among ` +
          `${[...remaining.keys()].sort().join(', ')} — no deletion order can be safe.`
      );
    }
    for (const table of ready) {
      ordered.push(table);
      remaining.delete(table);
    }
  }
  return ordered;
}

/** The {@link idKey} of a UUID, for a SQL text expression. Conflates other ids. */
function sqlUuidKey(text: string): string {
  return `translate(lower(${text}), '{}-', '')`;
}

/** {@link idKey} of a SQL text expression. */
function sqlIdKey(text: string): string {
  const key = sqlUuidKey(text);
  return `CASE WHEN ${key} ~ '${UUID_KEY.source}' THEN ${key} ELSE ${text} END`;
}

/** The bound params of one statement. */
class Params {
  readonly values: Array<ReadonlyArray<string>> = [];

  /**
   * The condition that the {@link idKey} of a SQL text expression is one of `keys`. It tests the
   * two kinds of key apart, which spares each row {@link sqlIdKey}'s regular expression.
   */
  isAnyOf(text: string, keys: ReadonlyArray<string>): string {
    const uuids = keys.filter((key) => UUID_KEY.test(key));
    const others = keys.filter((key) => !UUID_KEY.test(key));
    const tests: string[] = [];
    if (uuids.length > 0) tests.push(`${sqlUuidKey(text)} = ANY(${this.#bind(uuids)})`);
    if (others.length > 0) tests.push(`${text} = ANY(${this.#bind(others)})`);
    return tests.length > 0 ? `(${tests.join(' OR ')})` : 'false';
  }

  #bind(keys: ReadonlyArray<string>): string {
    return `$${this.values.push(keys)}::text[]`;
  }
}

/** What an eviction matches rows and creates against, as {@link idKey}s. */
interface EvictedKeys {
  /** The project's pivots that are only an unsynced create, with no row to resolve through. */
  readonly pivots: ReadonlyMap<ProjectPivot, ReadonlyArray<string>>;
  readonly project: string;
}

/**
 * The condition matching what belongs to the project under one entry: its rows, or the unsynced
 * creates in `intents`, read from their `change` as the create overlay reads a create. A foreign key
 * resolves through the project's pivot rows, and its pivots that are only an unsynced create.
 *
 * Table and column identifiers come from the compile-time constant map, never from user input; ids
 * are always bound params, as in `evictWorkspace`.
 */
function inProject(
  resolution: ProjectScopedResolution,
  source: 'creates' | 'rows',
  evicted: EvictedKeys,
  params: Params
): string {
  const read = (column: string): string =>
    source === 'rows' ? `"${column}"::text` : `change->>'${column}'`;
  const viaPivot = (column: string, pivot: ProjectPivot): string => {
    const id = `"${pivot.idColumn}"`;
    // Two synced columns compare as they are; a payload may spell the id differently.
    const [key, pivotKey] =
      source === 'rows' ? [`"${column}"`, id] : [sqlIdKey(read(column)), sqlIdKey(`${id}::text`)];
    const project = params.isAnyOf(`"${pivot.projectColumn}"::text`, [evicted.project]);
    const unsynced = params.isAnyOf(read(column), evicted.pivots.get(pivot) ?? []);
    return `(${key} IN (SELECT ${pivotKey} FROM "${pivot.table}" WHERE ${project}) OR ${unsynced})`;
  };
  switch (resolution.kind) {
    case 'self':
      // A create of the project itself is a write to that entity.
      return params.isAnyOf(source === 'rows' ? read(resolution.idColumn) : 'entity_id::text', [
        evicted.project,
      ]);
    case 'direct':
      return params.isAnyOf(read(resolution.column), [evicted.project]);
    case 'via-pivot':
      return viaPivot(resolution.column, resolution.pivot);
    case 'pivot-endpoints':
      return resolution.columns.map((column) => viaPivot(column, resolution.pivot)).join(' OR ');
  }
}

/** The entity key of an entry's rows; `undefined` when the entry names none (always so for an edge table). */
function entityKey(resolution: ProjectScopedResolution): string | undefined {
  return resolution.kind === 'pivot-endpoints' ? undefined : (resolution.idColumn ?? undefined);
}

/** Drop from `keys`, a set of {@link idKey}s, those of the rows `table` holds. */
async function dropSynced(
  tx: PgliteTransaction,
  keys: Set<string>,
  table: string,
  idColumn: string
): Promise<void> {
  if (keys.size === 0) return;
  const id = `"${idColumn}"::text`;
  const params = new Params();
  const synced = await tx.query<{ id: string }>(
    `SELECT ${id} AS id FROM "${table}" WHERE ${params.isAnyOf(id, [...keys])}`,
    params.values
  );
  for (const row of synced.rows) keys.delete(idKey(row.id));
}

/**
 * The project's pivots that have no row, by the creates that name the project: those in the log, and
 * `quarantined`, the {@link idKey}s of those the quarantine ties to it, by project column. One with a
 * row is left out, since the row decides: it may have moved to another project since its create.
 */
async function unsyncedPivots(
  tx: PgliteTransaction,
  project: string,
  quarantined: ReadonlyMap<string, ReadonlyArray<string>>,
  scopedTables: EvictProjectScopedTables
): Promise<EvictedKeys['pivots']> {
  const pivots = new Map<ProjectPivot, ReadonlyArray<string>>();
  for (const resolution of Object.values(scopedTables)) {
    if (!('pivot' in resolution) || pivots.has(resolution.pivot)) continue;
    const { pivot } = resolution;
    const ofCreates = new Params();
    const creates = await tx.query<{ id: string }>(
      `SELECT entity_id::text AS id FROM intents WHERE expected_revision = 0 ` +
        `AND ${ofCreates.isAnyOf(`change->>'${pivot.projectColumn}'`, [project])}`,
      ofCreates.values
    );
    const keys = new Set([
      ...(quarantined.get(pivot.projectColumn) ?? []),
      ...creates.rows.map((row) => idKey(row.id)),
    ]);
    await dropSynced(tx, keys, pivot.table, pivot.idColumn);
    pivots.set(pivot, [...keys]);
  }
  return pivots;
}

/**
 * The entities of the project the intent log may hold writes for: the keys of its rows in every
 * entity table, and the entities of its creates not synced yet. A create still in the log whose
 * entity has a row is not one of those: the row decides, since it may have moved to another project
 * since its create. Only for a UUID, though: any other id may be unique in its table alone, so the
 * row can be another entity's, and the create counts. Read before any row is deleted, since a
 * `via-pivot` table and an unsynced create of a dependent row both resolve through the pivot's rows.
 */
async function projectEntities(
  tx: PgliteTransaction,
  evicted: EvictedKeys,
  scopedTables: EvictProjectScopedTables
): Promise<ReadonlyArray<EntityId>> {
  const ids = new Set<string>();
  const created = new Set<string>();
  for (const [table, resolution] of Object.entries(scopedTables)) {
    const key = entityKey(resolution);
    if (key === undefined) continue;
    const ofRows = new Params();
    const rows = await tx.query<{ id: string }>(
      `SELECT "${key}"::text AS id FROM "${table}" ` +
        `WHERE ${inProject(resolution, 'rows', evicted, ofRows)}`,
      ofRows.values
    );
    for (const row of rows.rows) ids.add(row.id);
    const ofCreates = new Params();
    const creates = await tx.query<{ id: string }>(
      `SELECT entity_id::text AS id FROM intents ` +
        `WHERE expected_revision = 0 AND (${inProject(resolution, 'creates', evicted, ofCreates)})`,
      ofCreates.values
    );
    for (const row of creates.rows) created.add(row.id);
  }
  // Against every entity table: a create does not say which table it is for, and one can match the
  // entry of a table other than its own, which has no row for it.
  const unsynced = new Set([...created].map(idKey).filter((key) => UUID_KEY.test(key)));
  for (const [table, resolution] of Object.entries(scopedTables)) {
    const key = entityKey(resolution);
    if (key !== undefined) await dropSynced(tx, unsynced, table, key);
  }
  for (const id of created) {
    const key = idKey(id);
    if (!UUID_KEY.test(key) || unsynced.has(key)) ids.add(id);
  }
  return [...ids].map((id) => asEntityId(id));
}

/**
 * Delete every row belonging to one project, every intent for its entities, and every quarantined
 * intent not known to be another project's, leaving the rest of the workspace in place.
 *
 * The narrow sibling of `evictWorkspace`: the primitive a host calls when the application's server
 * withdraws the user's access to one project. In one transaction it reads the project's entities
 * (see {@link ProjectScopedResolution}): with a map of `projects`, `tasks` and `comments`, the
 * project itself, its tasks and the comments on them. It deletes their rows in the store's `intents`
 * table, queued and unsent writes included, then the project's rows table by table. An entity with a
 * UUID and a synced row belongs to the project that row names, whatever its create in the log says,
 * so a task that moved to another project keeps its row and its writes. Any other id may name a row of
 * each table, so its unsynced create decides too: such a task keeps its row, but its logged writes go
 * while a create naming this project is in the log or the quarantine. It also deletes the
 * quarantined rows (`readQuarantinedIntents`) that name the project or one of its entities, and
 * those that cannot be attributed to any project, since they may hold the project's content; a row
 * attributable to another project stays (see `purgeProjectQuarantine`). The entities of the
 * project's quarantined creates count as its entities, and so do those of the logged creates that
 * depend on them, so their logged writes go too. A synced row that depends on a pivot with no row
 * here (a comment that arrived before its task) goes when a logged or quarantined create of the
 * pivot puts it in the project. It returns all those
 * entities: the host passes them to the write-path coordinator's `evictEntities`, which drops them
 * from its log in memory, so none of their writes is sent, overlays or is listed as a reject.
 *
 * A UUID matches in any spelling Postgres reads (upper case, without hyphens, in braces), whether
 * `projectId`, a project column or a write spells it so; any other id matches exactly.
 *
 * Not covered: an edit of an entity that has no row here and whose create is neither in the log nor
 * in the quarantine (a confirmed create collected before its row synced, or a quarantined one the
 * user dismissed), and a synced row that depends on such an entity. Nothing here ties them to the
 * project: the edit's `change` names only the fields it edits, and the row only its missing pivot.
 * They stay, and the server refuses the edit. Nor is a create whose `emit` has not persisted it yet:
 * this reads the `intents` table, and the coordinator, which holds the create in memory, cannot tell
 * which project it is for. The next flush sends it and the server refuses it. Issuing the eviction
 * again once that `emit` has resolved drops the create if it is still in the log.
 *
 * Idempotent, like `evictWorkspace`, and like it a failure or an interruption rolls back the whole
 * eviction and the host must issue it again.
 */
export async function evictProject(
  engine: PgliteEngine,
  projectId: ProjectId,
  scopedTables: EvictProjectScopedTables
): Promise<ReadonlyArray<EntityId>> {
  const order = projectEvictionOrder(scopedTables);
  return engine.transaction(async (tx) => {
    const project = idKey(projectId);
    let pivots = await unsyncedPivots(tx, project, new Map(), scopedTables);
    let evicted: EvictedKeys = { pivots, project };
    let known = await projectEntities(tx, evicted, scopedTables);
    // First: attributing a quarantined row reads the rows and intents deleted below.
    const unsynced = await purgeProjectQuarantine(tx, projectId, known, scopedTables);
    if (unsynced.entities.length > 0 || [...unsynced.pivots.values()].flat().length > 0) {
      // A quarantined create can be a pivot too: find the synced rows that depend on it.
      pivots = await unsyncedPivots(tx, project, unsynced.pivots, scopedTables);
      evicted = { pivots, project };
      known = await projectEntities(tx, evicted, scopedTables);
    }
    const entities = new Set([...known, ...unsynced.entities]);
    if (entities.size > 0) {
      // As text: a quarantined row's entity id need not be a value of the column's type.
      const params = new Params();
      const written = params.isAnyOf('entity_id::text', [...entities].map(idKey));
      const deleted = await tx.query<{ id: string }>(
        `DELETE FROM intents WHERE ${written} RETURNING entity_id::text AS id`,
        params.values
      );
      // The caller matches its log by the spelling the log uses, which a text column keeps.
      for (const { id } of deleted.rows) entities.add(asEntityId(id));
    }
    for (const table of order) {
      const resolution = scopedTables[table];
      // `projectEvictionOrder` only ever emits keys it read out of this same map.
      if (resolution === undefined) continue;
      const params = new Params();
      const rows = inProject(resolution, 'rows', evicted, params);
      await tx.query(`DELETE FROM "${table}" WHERE ${rows}`, params.values);
    }
    return [...entities];
  });
}
