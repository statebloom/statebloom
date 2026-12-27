// Permission/eviction: on access change, scoped rows are deleted so a revoked workspace's data can
// never surface in a projection. Ids are always bound params.
import {
  asEntityId,
  asIntentId,
  type IntentId,
  type ProjectId,
  type WorkspaceId,
} from '@statebloom/core';
import type { PgliteEngine, PgliteTransaction } from './engine.js';
import { evictHeldWrites, projectNamer, type EvictedEntity } from './evict-quarantine.js';
import { idKey, UUID_KEY } from './id-key.js';
import { internalsOf, type WritePathCoordinator } from './intent/coordinator.js';
import { clearQuarantine } from './intent/quarantine.js';
import {
  definedTables,
  dropRetiredTables,
  quoteIdent,
  type ClientSchema,
} from './schema-loader.js';

/**
 * Project-granular eviction.
 *
 * {@link EvictScopedTables}, a column per table, does not generalise to project scope, for a structural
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
 * are always bound params.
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
      return params.isAnyOf(source === 'rows' ? read(resolution.idColumn) : 'entity_id', [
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

/** The entities of `table` with an unsynced create in the log that meets `condition`. */
async function createsOf(
  tx: PgliteTransaction,
  table: string,
  condition: (params: Params) => string
): Promise<ReadonlyArray<string>> {
  const params = new Params();
  const creates = await tx.query<{ id: string }>(
    `SELECT entity_id AS id FROM intents WHERE expected_revision = 0 ` +
      `AND ${params.isAnyOf('entity_table', [table])} AND (${condition(params)})`,
    params.values
  );
  return creates.rows.map((row) => row.id);
}

/**
 * The project's pivots that have no row, by the creates that name the project: those in the log,
 * and `held`, the {@link idKey}s of those the quarantine and the conflicts tie to it, by table. One
 * with a row is left out, since the row decides: it may have moved to another project since its
 * create.
 */
async function unsyncedPivots(
  tx: PgliteTransaction,
  project: string,
  held: ReadonlyMap<string, ReadonlyArray<string>>,
  scopedTables: EvictProjectScopedTables
): Promise<EvictedKeys['pivots']> {
  const pivots = new Map<ProjectPivot, ReadonlyArray<string>>();
  for (const resolution of Object.values(scopedTables)) {
    if (!('pivot' in resolution) || pivots.has(resolution.pivot)) continue;
    const { pivot } = resolution;
    const creates = await createsOf(tx, pivot.table, (params) =>
      params.isAnyOf(`change->>'${pivot.projectColumn}'`, [project])
    );
    const keys = new Set([...(held.get(pivot.table) ?? []), ...creates.map(idKey)]);
    await dropSynced(tx, keys, pivot.table, pivot.idColumn);
    pivots.set(pivot, [...keys]);
  }
  return pivots;
}

/**
 * The entities of the project the intent log may hold writes for: the keys of its rows in every
 * entity table, and the entities of its creates not synced yet. A create still in the log whose
 * entity has a row is not one of those: the row decides, since it may have moved to another project
 * since its create. Read before any row is deleted, since a `via-pivot` table and an unsynced
 * create of a dependent row both resolve through the pivot's rows.
 */
async function projectEntities(
  tx: PgliteTransaction,
  evicted: EvictedKeys,
  scopedTables: EvictProjectScopedTables
): Promise<ReadonlyArray<EvictedEntity>> {
  const entities: EvictedEntity[] = [];
  for (const [table, resolution] of Object.entries(scopedTables)) {
    const key = entityKey(resolution);
    if (key === undefined) continue;
    const ofRows = new Params();
    const rows = await tx.query<{ id: string }>(
      `SELECT "${key}"::text AS id FROM "${table}" ` +
        `WHERE ${inProject(resolution, 'rows', evicted, ofRows)}`,
      ofRows.values
    );
    const created = await createsOf(tx, table, (params) =>
      inProject(resolution, 'creates', evicted, params)
    );
    const unsynced = new Set(created.map(idKey));
    await dropSynced(tx, unsynced, table, key);
    for (const id of [
      ...rows.rows.map((row) => row.id),
      ...created.filter((it) => unsynced.has(idKey(it))),
    ]) {
      entities.push({ id: asEntityId(id), table });
    }
  }
  return entities;
}

/** The ids of the project's rows in every pivot table, with its unsynced pivots. */
async function projectPivots(
  tx: PgliteTransaction,
  evicted: EvictedKeys
): Promise<EvictedKeys['pivots']> {
  const pivots = new Map<ProjectPivot, ReadonlyArray<string>>();
  for (const [pivot, unsynced] of evicted.pivots) {
    const params = new Params();
    const rows = await tx.query<{ id: string }>(
      `SELECT "${pivot.idColumn}"::text AS id FROM "${pivot.table}" ` +
        `WHERE ${params.isAnyOf(`"${pivot.projectColumn}"::text`, [evicted.project])}`,
      params.values
    );
    pivots.set(pivot, [...unsynced, ...rows.rows.map((row) => row.id)]);
  }
  return pivots;
}

/** What {@link evictProject} evicted: the coordinator's `evict` takes it as it is. */
export interface EvictedWrites {
  /** The project's entities: every write to one is gone, and so must be what memory holds of it. */
  readonly entities: ReadonlyArray<EvictedEntity>;
  /** Single writes that are gone while their entity stays: its conflicts with a row of the project. */
  readonly intents: ReadonlyArray<IntentId>;
  /**
   * Whether a row of the server names the project, one of its entities or one of its pivot rows. The
   * coordinator asks it about the answer to a write that was on the wire during the eviction.
   * `entityTable` is the table of that write, whose columns the row has.
   */
  readonly namesProject: (value: unknown, entityTable: string) => boolean;
}

/**
 * Delete every row belonging to one project, every intent for its entities, and every conflict and
 * quarantined intent not known to be another project's, leaving the rest of the workspace in place.
 *
 * The narrow sibling of `revokeWorkspace`: the primitive a host calls when the application's server
 * withdraws the user's access to one project. In one transaction it reads the project's entities
 * (see {@link ProjectScopedResolution}): with a map of `projects`, `tasks` and `comments`, the
 * project itself, its tasks and the comments on them. It deletes their rows in the store's `intents`
 * table, queued and unsent writes included, then the project's rows table by table. An entity with a
 * synced row belongs to the project that row names, whatever its create in the log says, so a task
 * that moved to another project keeps its row and its writes. It also deletes the
 * quarantined rows (`readQuarantinedIntents`) and the conflicts, by the server's row in their
 * `conflict_snapshot`, that name the project or one of its entities, and those that cannot be
 * attributed to any project, since they may hold the project's content; one attributable to another
 * project stays (see `evictHeldWrites`). The entities of the project's quarantined creates count as
 * its entities, and so do those with no synced row that a conflict puts in it and those of the logged
 * creates that depend on either, so their logged writes go too. A synced row that depends on a pivot with no row
 * here (a comment that arrived before its task) goes when a logged or quarantined create of the
 * pivot puts it in the project. It returns all those entities, with the conflicts that went while
 * their entity stayed: the host passes the result to the write-path coordinator's `evict`, which
 * drops them from its log in memory, so none of those writes is sent, overlays or is listed as a
 * conflict or a reject.
 *
 * The host stops the project's sync feed first: a batch applied after this writes its rows again.
 *
 * An id is compared only with the ids of the table it refers to, so with integer ids, task 7 and
 * project 7 are apart. An entity's table is the `entityTable` its writes were emitted with, and the
 * table of an id under a column is the one `scopedTables` gives for it. A column the map does not
 * declare counts when it holds a UUID or another string that is not a number.
 *
 * A UUID matches in any spelling Postgres reads (upper case, without hyphens, in braces), whether
 * `projectId`, a project column or a write spells it so; any other id matches exactly.
 *
 * Not covered: an edit of an entity that has no row here and whose create is neither in the log nor
 * in the quarantine (a confirmed create collected before its row synced, or a quarantined one the
 * user dismissed), and a synced row that depends on such an entity. Nothing here ties them to the
 * project: the edit's `change` names only the fields it edits, and the row only its missing pivot.
 * They stay, and the server refuses the edit. So does the user's own edit that moves an entity of
 * another project into this one: its `change` holds the project's id and the user's words. Nor is a
 * create whose `emit` has not persisted it yet:
 * this reads the `intents` table, and the coordinator, which holds the create in memory, cannot tell
 * which project it is for. The next flush sends it and the server refuses it. Issuing the eviction
 * again once that `emit` has resolved drops the create if it is still in the log.
 *
 * It reaches the tables of `scopedTables` only, so not one that an earlier schema version defined and
 * the current one does not: an application that retires a project-scoped table drops it in the same
 * version.
 *
 * Idempotent, like `revokeWorkspace`, and like it a failure or an interruption rolls back the whole
 * eviction and the host must issue it again.
 */
export async function evictProject(
  engine: PgliteEngine,
  projectId: ProjectId,
  scopedTables: EvictProjectScopedTables
): Promise<EvictedWrites> {
  const order = projectEvictionOrder(scopedTables);
  return engine.transaction(async (tx) => {
    const project = idKey(projectId);
    let pivots = await unsyncedPivots(tx, project, new Map(), scopedTables);
    let evicted: EvictedKeys = { pivots, project };
    let known = await projectEntities(tx, evicted, scopedTables);
    // First: attributing a held write reads the rows and intents deleted below.
    const held = await evictHeldWrites(tx, projectId, scopedTables);
    if (held.entities.length > 0 || [...held.unsynced.values()].flat().length > 0) {
      // Its entity can be a pivot too: find the synced rows that depend on it.
      pivots = await unsyncedPivots(tx, project, held.unsynced, scopedTables);
      evicted = { pivots, project };
      known = await projectEntities(tx, evicted, scopedTables);
    }
    // By table and id as spelled: the caller matches its log by the spelling the log uses, which a
    // text column keeps.
    const entities = new Map<string, EvictedEntity>();
    const byTable = new Map<string, Set<string>>();
    const addEntity = (entity: EvictedEntity): void => {
      entities.set(JSON.stringify([entity.table, entity.id]), entity);
      const keys = byTable.get(entity.table);
      if (keys === undefined) byTable.set(entity.table, new Set([idKey(entity.id)]));
      else keys.add(idKey(entity.id));
    };
    for (const entity of [...known, ...held.entities]) addEntity(entity);
    const namesProject = projectNamer(
      projectId,
      [...entities.values()],
      await projectPivots(tx, evicted),
      scopedTables
    );
    const intents: IntentId[] = [];
    if (entities.size > 0 || held.intents.length > 0) {
      const params = new Params();
      const conditions = [...byTable].map(
        ([table, keys]) =>
          `${params.isAnyOf('entity_table', [table])} AND ${params.isAnyOf('entity_id', [...keys])}`
      );
      conditions.push(params.isAnyOf('id', held.intents.map(idKey)));
      const deleted = await tx.query<{ entity: string; id: string; table: string }>(
        `DELETE FROM intents WHERE ${conditions.join(' OR ')} ` +
          'RETURNING id, entity_table AS table, entity_id AS entity',
        params.values
      );
      for (const { entity, id, table } of deleted.rows) {
        if (byTable.get(table)?.has(idKey(entity))) addEntity({ id: asEntityId(entity), table });
        else intents.push(asIntentId(id));
      }
    }
    for (const table of order) {
      const resolution = scopedTables[table];
      // `projectEvictionOrder` only ever emits keys it read out of this same map.
      if (resolution === undefined) continue;
      const params = new Params();
      const rows = inProject(resolution, 'rows', evicted, params);
      await tx.query(`DELETE FROM "${table}" WHERE ${rows}`, params.values);
    }
    return { entities: [...entities.values()], intents, namesProject };
  });
}

/**
 * What a workspace revocation deletes from each table of the application's schema: the column that
 * holds a row's workspace id, or `null` for a table that is not scoped to the workspace, whose rows
 * stay. Supplied by the consumer, so this kernel routine names no app table.
 */
export type EvictScopedTables = Readonly<Record<string, string | null>>;

/**
 * Why {@link revokeWorkspace} rejected:
 * - `'other-workspace'`: the id is not that of the workspace the coordinator serves. Nothing was
 *   deleted.
 * - `'unlisted-table'`: the schema defines a table that `scopedTables` does not list, so its rows
 *   would have stayed unnoticed. Nothing was deleted.
 * - `'unknown-table'`: everything known was deleted, but the store predates the table inventory and
 *   holds a table nothing accounts for, which was kept. Only `wipe()` is sure to remove it.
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
 * `reason` `'revoked'`. One transaction deletes its intents, unsent writes included, the whole intent
 * quarantine and its rows in every table `scopedTables` gives a column for, and drops every table an
 * earlier schema version defined and `schema` does not. Once it has committed, the coordinator drops
 * all it holds in memory, so nothing of the workspace overlays, is listed or is sent any more, and
 * the answer to a write on the wire is dropped.
 *
 * A failure or an interruption (a closed tab, a killed worker) before the commit leaves everything as
 * it was, in the store and in memory. Nothing records that it was under way and no boot resumes it:
 * the host must ask again until it resolves. Idempotent, so repeating it is safe. Rejects with
 * {@link RevokeWorkspaceError} for a mistake in the options and for a table it cannot account for.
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
  const unlisted = definedTables(schema).filter((table) => !Object.hasOwn(scopedTables, table));
  if (unlisted.length > 0) {
    throw new RevokeWorkspaceError(
      'unlisted-table',
      `[store] scopedTables does not list ${unlisted.join(', ')}: name the column with the ` +
        'workspace id, or null for a table that is not scoped to the workspace'
    );
  }
  const complete = await served.discard(() =>
    engine.transaction((tx) => deleteWorkspace(tx, workspaceId, schema, scopedTables))
  );
  if (!complete) {
    throw new RevokeWorkspaceError(
      'unknown-table',
      '[store] the workspace was revoked, but the store holds a table that no known schema version ' +
        'defines and that may have data of it: call wipe()'
    );
  }
}

/**
 * The part of a workspace revocation that is on disk, which needs no coordinator. False when it left
 * a table that nothing accounts for.
 */
async function deleteWorkspace(
  tx: PgliteTransaction,
  workspaceId: WorkspaceId,
  schema: ClientSchema,
  scopedTables: EvictScopedTables
): Promise<boolean> {
  const complete = await dropRetiredTables(tx, schema, Object.keys(scopedTables));
  await clearQuarantine(tx);
  const scoped = Object.entries({ ...scopedTables, intents: 'workspace_id' }).filter(
    (entry): entry is [string, string] => entry[1] !== null
  );
  const present = await tx.query<{ name: string }>(
    'SELECT name FROM unnest($1::text[]) AS name WHERE to_regclass(quote_ident(name)) IS NOT NULL',
    [scoped.map(([table]) => table)]
  );
  const names = new Set(present.rows.map((row) => row.name));
  for (const [table, column] of scoped) {
    if (!names.has(table)) continue;
    const params = new Params();
    const ofWorkspace = params.isAnyOf(`${quoteIdent(column)}::text`, [idKey(workspaceId)]);
    await tx.query(`DELETE FROM ${quoteIdent(table)} WHERE ${ofWorkspace}`, params.values);
  }
  return complete;
}
