// What a revocation deletes from the store, inside the transaction of `revoke.ts`. On access change,
// scoped rows are deleted so a revoked workspace's data can never surface in a projection. Ids are always
// bound params.
import {
  asEntityId,
  asIntentId,
  type IntentId,
  type ProjectId,
  type WorkspaceId,
} from '@statebloom/core';
import type { PgliteTransaction } from './engine.js';
import {
  revokedConflicts,
  NEWEST_CREATES,
  projectNamer,
  type RevokedEntity,
} from './revoke-conflicts.js';
import { canonicalId, idKey, UUID_KEY } from './id-key.js';
import { INTENTS_TABLE } from './intent/table.js';
import { DROP_STAGED_ROWS, quoteIdent, quoteLiteral } from './store-tables.js';

/**
 * Project-granular revocation.
 *
 * {@link RevokeScopedTables}, a column per table, does not generalise to project scope, for a structural
 * reason: in a project-scoped map, one table is the project itself (`id`), some tables carry a
 * project column, and others reach one only through another table (a comment through its task, for
 * example). So a project-scoped entry has to declare a resolution strategy; a column name is insufficient.
 *
 * The pivot table is declared per entry rather than hard-coded, for the same reason
 * `RevokeScopedTables` is injected: this routine names no app table.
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
 * Every entry names its entity key. The rows of a `self` table, and of any other whose `idColumn` is a
 * column name, are entities the intent log may
 * hold writes for, keyed by that column. An entry with `idColumn: null` is
 * still deleted but contributes no entities and no unsynced-create condition. The key is required rather than defaulted: a default of `'id'` fails the query on
 * a link table with no single id column (a `(task_id, user_id)` follower table, say) and rolls back
 * the whole revocation, and no default leaves the writes of an omitted entity table in the log after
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
      readonly idColumn: string | null;
      readonly kind: 'pivot-endpoints';
      readonly pivot: ProjectPivot;
    };

/** The project-scoped revocation allowlist, supplied by the consumer. */
export type RevokeProjectScopedTables = Readonly<Record<string, ProjectScopedResolution>>;

/**
 * The tables an entry must read to identify its own rows. A table that is read cannot be deleted
 * until every entry reading it has been deleted first; see {@link projectRevocationOrder}.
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
 * revocation, which on a confidentiality path is the worst failure mode because it looks exactly like
 * success.
 *
 * Taking the order from `Object.entries` would make correctness depend on where an entry happens to
 * be appended. Instead the order is computed from the read dependencies the map itself declares: a
 * table is eligible for deletion only once no remaining entry still reads it. An entry added
 * anywhere in the map is therefore ordered correctly by construction, and a resolution cycle throws
 * rather than silently under-deleting. Ties are broken alphabetically so the emitted order is
 * deterministic and testable.
 */
export function projectRevocationOrder(
  scopedTables: RevokeProjectScopedTables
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
        `[store] the project-scoped table map has a resolution cycle among ` +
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

/** Where a condition reads an entity: its synced row, or the `change` of its create in the log. */
type Source = 'creates' | 'rows';

/**
 * Pivots as {@link idKey}s, for each {@link Source} that names one. A create of a pivot counts for the user's own
 * creates on it, and for a synced row only once the server accepted it: until then the server's pivot of
 * that id may be another client's.
 */
type PivotKeys = ReadonlyMap<ProjectPivot, Readonly<Record<Source, ReadonlyArray<string>>>>;

/** Ids by the table whose rows they are, as {@link idKey}s. */
type KeysByTable = ReadonlyMap<string, ReadonlyArray<string>>;

/** What a revocation matches rows and creates against, as {@link idKey}s. */
interface RevokedKeys {
  /** What a conflict or a create ties to another project or to none, with no synced row that says so. */
  readonly elsewhere: KeysByTable;
  /** Every pivot with a create in the log that counts, whichever project it names. */
  readonly logged: PivotKeys;
  /** The project's pivots that are only an unsynced create, with no row to resolve through. */
  readonly pivots: PivotKeys;
  readonly project: string;
}

/**
 * The condition matching what belongs to the project under one entry: its rows, or the unsynced
 * creates in `statebloom_intents`, read from their `change` as the create overlay reads a create. A foreign key
 * resolves through the project's pivot rows, and its pivots that are only an unsynced create.
 *
 * Table and column identifiers come from the compile-time constant map, never from user input; ids
 * are always bound params.
 */
function inProject(
  resolution: ProjectScopedResolution,
  source: Source,
  revoked: RevokedKeys,
  params: Params
): string {
  const read = (column: string): string => readColumn(source, column);
  const viaPivot = (column: string, pivot: ProjectPivot): string => {
    const { key, pivotKey } = pivotJoin(source, column, pivot);
    const project = params.isAnyOf(`${quoteIdent(pivot.projectColumn)}::text`, [revoked.project]);
    const unsynced = params.isAnyOf(read(column), revoked.pivots.get(pivot)?.[source] ?? []);
    return `(${key} IN (SELECT ${pivotKey} FROM ${quoteIdent(pivot.table)} WHERE ${project}) OR ${unsynced})`;
  };
  switch (resolution.kind) {
    case 'self':
      return params.isAnyOf(read(resolution.idColumn), [revoked.project]);
    case 'direct':
      return params.isAnyOf(read(resolution.column), [revoked.project]);
    case 'via-pivot':
      return viaPivot(resolution.column, resolution.pivot);
    case 'pivot-endpoints':
      return resolution.columns.map((column) => viaPivot(column, resolution.pivot)).join(' OR ');
  }
}

/** The text of a column: of a synced row, or of the `change` of a write. */
function readColumn(source: Source, column: string): string {
  return source === 'rows' ? `${quoteIdent(column)}::text` : `change->>${quoteLiteral(column)}`;
}

/** A foreign key and the pivot's own key, in a form that compares. */
function pivotJoin(
  source: Source,
  column: string,
  pivot: ProjectPivot
): { readonly key: string; readonly pivotKey: string } {
  const id = quoteIdent(pivot.idColumn);
  // Two synced columns compare as they are; a payload may spell the id differently.
  return source === 'rows'
    ? { key: quoteIdent(column), pivotKey: id }
    : { key: sqlIdKey(readColumn(source, column)), pivotKey: sqlIdKey(`${id}::text`) };
}

/**
 * The condition matching what names a pivot the store does not know: the pivot has no row and no create that
 * counts (see {@link PivotKeys}), and nothing else ties it, or the entity itself, to another project or to none.
 * It may be the revoked project's.
 * What names no pivot at all does not match.
 */
function isUnattributed(
  table: string,
  { column, idColumn, pivot }: Extract<ProjectScopedResolution, { kind: 'via-pivot' }>,
  source: Source,
  { elsewhere, logged }: RevokedKeys,
  params: Params
): string {
  const named = readColumn(source, column);
  const { key, pivotKey } = pivotJoin(source, column, pivot);
  const known = [...(logged.get(pivot)?.[source] ?? []), ...(elsewhere.get(pivot.table) ?? [])];
  const conditions = [
    `${named} IS NOT NULL`,
    `(${key} IN (SELECT ${pivotKey} FROM ${quoteIdent(pivot.table)})) IS NOT TRUE`,
    `NOT ${params.isAnyOf(named, known)}`,
  ];
  if (idColumn !== null) {
    const id = source === 'rows' ? `${quoteIdent(idColumn)}::text` : 'entity_id';
    conditions.push(`NOT ${params.isAnyOf(id, elsewhere.get(table) ?? [])}`);
  }
  return `(${conditions.join(' AND ')})`;
}

/**
 * The condition matching what may be the revoked project's although nothing accepted says so, or undefined for
 * a table whose rows say it themselves: what {@link isUnattributed} matches of a dependent table, and the rows
 * of an edge table with an end that only a create of the user's own puts in the project.
 */
function mayBeInProject(
  table: string,
  resolution: ProjectScopedResolution,
  source: Source,
  revoked: RevokedKeys,
  params: Params
): string | undefined {
  if (resolution.kind === 'via-pivot') {
    return isUnattributed(table, resolution, source, revoked, params);
  }
  if (resolution.kind !== 'pivot-endpoints' || source === 'creates') return undefined;
  const named = revoked.pivots.get(resolution.pivot)?.creates ?? [];
  return resolution.columns
    .map((column) => params.isAnyOf(readColumn(source, column), named))
    .join(' OR ');
}

/** Drop from `keys`, a set of {@link idKey}s, those of the rows `table` holds. */
async function dropSynced(
  tx: PgliteTransaction,
  keys: Set<string>,
  table: string,
  idColumn: string
): Promise<void> {
  if (keys.size === 0) return;
  const id = `${quoteIdent(idColumn)}::text`;
  const params = new Params();
  const synced = await tx.query<{ id: string }>(
    `SELECT ${id} AS id FROM ${quoteIdent(table)} WHERE ${params.isAnyOf(id, [...keys])}`,
    params.values
  );
  for (const row of synced.rows) keys.delete(idKey(row.id));
}

/** The entities of `table` whose newest create in the log meets `condition`. */
async function createsOf(
  tx: PgliteTransaction,
  table: string,
  condition: (params: Params) => string
): Promise<ReadonlyArray<string>> {
  const params = new Params();
  const creates = await tx.query<{ id: string }>(
    `SELECT entity_id AS id FROM ${NEWEST_CREATES} ` +
      `WHERE ${params.isAnyOf('entity_table', [table])} AND (${condition(params)})`,
    params.values
  );
  return creates.rows.map((row) => row.id);
}

/**
 * The pivots with a create in the log, and of the project's those that have no row: by the creates that name
 * the project, and `held`, the {@link idKey}s of those the conflicts tie to it, by table. One of
 * the project's with a row is left out, since the row decides: it may have moved to another project since
 * its create.
 */
async function loggedPivots(
  tx: PgliteTransaction,
  project: string,
  held: KeysByTable,
  scopedTables: RevokeProjectScopedTables
): Promise<Pick<RevokedKeys, 'logged' | 'pivots'>> {
  const logged = new Map<ProjectPivot, Record<Source, ReadonlyArray<string>>>();
  const pivots = new Map<ProjectPivot, Record<Source, ReadonlyArray<string>>>();
  for (const resolution of Object.values(scopedTables)) {
    if (!('pivot' in resolution) || pivots.has(resolution.pivot)) continue;
    const { pivot } = resolution;
    const params = new Params();
    const named = params.isAnyOf(`change->>${quoteLiteral(pivot.projectColumn)}`, [project]);
    const { rows } = await tx.query<{
      id: string;
      isAccepted: boolean;
      isOfProject: boolean | null;
    }>(
      `SELECT entity_id AS id, "isAccepted", ${named} AS "isOfProject" FROM ${NEWEST_CREATES} ` +
        `WHERE ${params.isAnyOf('entity_table', [pivot.table])}`,
      params.values
    );
    const keysOf = (creates: typeof rows): string[] => creates.map((row) => idKey(row.id));
    const accepted = rows.filter((row) => row.isAccepted);
    const tied = held.get(pivot.table) ?? [];
    const ofRows = new Set([
      ...tied,
      ...keysOf(accepted.filter((row) => row.isOfProject === true)),
    ]);
    const ofProject = new Set([
      ...ofRows,
      ...keysOf(rows.filter((row) => row.isOfProject === true)),
    ]);
    await dropSynced(tx, ofProject, pivot.table, pivot.idColumn);
    logged.set(pivot, { creates: keysOf(rows), rows: keysOf(accepted) });
    pivots.set(pivot, {
      creates: [...ofProject],
      rows: [...ofRows].filter((key) => ofProject.has(key)),
    });
  }
  return { logged, pivots };
}

/** The entities of `table` the log has writes for, and no create. */
async function editedOnly(
  tx: PgliteTransaction,
  table: string
): Promise<ReadonlyMap<string, string>> {
  const params = new Params();
  const { rows } = await tx.query<{ id: string; isCreate: boolean }>(
    `SELECT DISTINCT entity_id AS id, op = 'create' AS "isCreate" FROM statebloom_intents ` +
      `WHERE ${params.isAnyOf('entity_table', [table])}`,
    params.values
  );
  const edited = new Map(rows.map((row) => [idKey(row.id), row.id]));
  for (const { id, isCreate } of rows) if (isCreate) edited.delete(idKey(id));
  return edited;
}

/**
 * The entities the intent log may hold writes for that go: those of the project, by the keys of its rows in
 * every entity table and its creates not synced yet, and those that nothing accepted ties to a
 * project (see {@link mayBeInProject}). A create still in the log whose
 * entity has a row is not one of those: the row decides, since it may have moved to another project
 * since its create. Read before any row is deleted, since a `via-pivot` table and an unsynced
 * create of a dependent row both resolve through the pivot's rows.
 */
async function revokedEntities(
  tx: PgliteTransaction,
  revoked: RevokedKeys,
  scopedTables: RevokeProjectScopedTables
): Promise<ReadonlyArray<RevokedEntity>> {
  const entities: RevokedEntity[] = [];
  for (const [table, resolution] of Object.entries(scopedTables)) {
    if (resolution.kind === 'self') {
      // The project itself, whether or not it has a row: its id says so.
      entities.push({ id: asEntityId(canonicalId(revoked.project)), table });
      continue;
    }
    const key = resolution.idColumn;
    if (key === null) continue;
    const goes = (source: Source, params: Params): string => {
      const ofProject = inProject(resolution, source, revoked, params);
      const loose = mayBeInProject(table, resolution, source, revoked, params);
      return loose === undefined ? ofProject : `${ofProject} OR ${loose}`;
    };
    const ofRows = new Params();
    const rows = await tx.query<{ id: string }>(
      `SELECT ${quoteIdent(key)}::text AS id FROM ${quoteIdent(table)} WHERE ${goes('rows', ofRows)}`,
      ofRows.values
    );
    const created = await createsOf(tx, table, (params) => goes('creates', params));
    const unsynced = new Map(created.map((id) => [idKey(id), id]));
    if (resolution.kind === 'via-pivot') {
      // With no row and no create, nothing says which pivot it is on.
      const edited = new Map(await editedOnly(tx, table));
      for (const id of revoked.elsewhere.get(table) ?? []) edited.delete(id);
      for (const [id, spelled] of edited) unsynced.set(id, spelled);
    }
    const left = new Set(unsynced.keys());
    await dropSynced(tx, left, table, key);
    for (const id of [
      ...rows.rows.map((row) => row.id),
      ...[...unsynced].filter(([it]) => left.has(it)).map(([, spelled]) => spelled),
    ]) {
      entities.push({ id: asEntityId(id), table });
    }
  }
  return entities;
}

/** The ids of the project's rows in every pivot table, with its unsynced pivots. */
async function projectPivots(
  tx: PgliteTransaction,
  revoked: RevokedKeys
): Promise<ReadonlyMap<ProjectPivot, ReadonlyArray<string>>> {
  const pivots = new Map<ProjectPivot, ReadonlyArray<string>>();
  for (const [pivot, unsynced] of revoked.pivots) {
    const params = new Params();
    const rows = await tx.query<{ id: string }>(
      `SELECT ${quoteIdent(pivot.idColumn)}::text AS id FROM ${quoteIdent(pivot.table)} ` +
        `WHERE ${params.isAnyOf(`${quoteIdent(pivot.projectColumn)}::text`, [revoked.project])}`,
      params.values
    );
    pivots.set(pivot, [...unsynced.creates, ...rows.rows.map((row) => row.id)]);
  }
  return pivots;
}

/** What {@link deleteProject} deleted, for the coordinator to drop from memory. */
export interface RevokedWrites {
  /**
   * The project's entities, and those that nothing ties to a project: every write to one is gone, and so
   * must be what memory holds of it.
   */
  readonly entities: ReadonlyArray<RevokedEntity>;
  /** The tables that lost rows no project could be found for, which can be another project's. */
  readonly incomplete: ReadonlyArray<string>;
  /**
   * Every write that is gone. Of an entity that stays, its conflicts with a row of the project. Of the
   * `entities`, also those that memory holds under another spelling of the id than the column prints: `08`.
   */
  readonly intents: ReadonlyArray<IntentId>;
  /**
   * Whether a row of the server names the project, one of its entities or one of its pivot rows. The
   * coordinator asks it about the answer to a write that was on the wire during the revocation.
   * `entityTable` is the table of that write, whose columns the row has.
   */
  readonly namesProject: (value: unknown, entityTable: string) => boolean;
}

/**
 * Delete every row belonging to one project, every intent for its entities, and every conflict and
 * dependent row not known to be of another project or of none, leaving the rest of the workspace in place.
 *
 * The narrow sibling of {@link deleteWorkspace}, for `revokeProject` (`revoke.ts`). It reads
 * the project's entities (see {@link ProjectScopedResolution}): with a map of `projects`, `tasks` and
 * `comments`, the project itself, its tasks and the comments on them. It deletes their rows in the
 * store's `statebloom_intents`
 * table, queued and unsent writes included, then the project's rows table by table. An entity with a
 * synced row belongs to the project that row names, whatever its create in the log says, so a task
 * that moved to another project keeps its row and its writes. It also deletes the conflicts, by the
 * server's row in their `conflict_snapshot`, that name the project or one of its entities, and those that
 * cannot be attributed to any project, since they may hold the project's content; one known to be in
 * another project, or in none, stays (see `revokedConflicts`). The entities with no synced row that a conflict puts in
 * the project count as its entities, and so do those of the logged creates that depend on them, so their
 * logged writes go too. A synced row that depends on a pivot with no row
 * here (a comment that arrived before its task) goes when a logged create of the
 * pivot, accepted by the server, puts it in the project. It returns all those entities, with the conflicts
 * that went while their entity stayed.
 *
 * A dependent entity (`via-pivot`: a comment, by its task) that nothing ties to a project may be the
 * revoked one's, so it goes too: its row, when its pivot has neither a row nor an accepted create here, its
 * create, when its pivot has neither a row nor any create, and every write to it when it has neither itself.
 * A conflict that names another project keeps it. An edge goes when a create that the server has not accepted
 * puts an end of it in the project. Such a row can be another project's, whose pivot the feed has not delivered
 * yet: `incomplete` names its table, which then needs a snapshot (`revoke` of the coordinator).
 *
 * An id is compared only with the ids of the table it refers to, so with integer ids, task 7 and
 * project 7 are apart. An entity's table is the `entityTable` its writes were emitted with, and the
 * table of an id under a column is the one `scopedTables` gives for it. A column the map does not
 * declare counts in a server's row when it holds a UUID or another string that is not a number. Which project
 * a create is in, only the columns its own table declares say.
 *
 * A create that the server refused made no row, and one it has not answered may not have. Its own writes go
 * with the project it names, and so do the user's creates that depend on it, but a synced row that names its
 * id is of a project that is not known: another client may have made the server's row of that id.
 *
 * A UUID matches in any spelling Postgres reads (upper case, without hyphens, in braces), whether
 * `projectId`, a project column or a write spells it so; any other id matches exactly.
 *
 * Not covered: an edit of a `direct` entity that has no row here and whose create is not in the log (a
 * confirmed create collected before its row synced). Nothing here ties it to the
 * project: the edit's `change` names only the fields it edits.
 * It stays, and the server refuses it. So does the user's own edit that moves an entity of
 * another project into this one: its `change` holds the project's id and the user's words. Nor is a
 * create emitted while this runs: it reads the `statebloom_intents` table, and the coordinator, which holds the
 * create in memory, cannot tell which project it is for. The next flush sends it and the server refuses
 * it. Asking for the revocation again drops the create if it is still in the log.
 *
 * The rows of a snapshot that is being applied (`STAGED_ROWS_TABLE`) go whole, whichever project they
 * are of: its batch fails, and the table keeps the rows it had.
 *
 * Idempotent, like {@link deleteWorkspace}.
 */
export async function deleteProject(
  tx: PgliteTransaction,
  projectId: ProjectId,
  scopedTables: RevokeProjectScopedTables
): Promise<RevokedWrites> {
  const order = projectRevocationOrder(scopedTables);
  const project = idKey(projectId);
  // A snapshot being applied may hold rows of the project. Without them its batch cannot be finished.
  await tx.exec(DROP_STAGED_ROWS);
  // All of this reads the rows and intents deleted below. The conflicts first: the entity of one can be a
  // pivot, and decide what goes with it.
  const held = await revokedConflicts(tx, projectId, scopedTables);
  const revoked: RevokedKeys = {
    ...(await loggedPivots(tx, project, held.unsynced, scopedTables)),
    elsewhere: held.elsewhere,
    project,
  };
  const known = await revokedEntities(tx, revoked, scopedTables);
  // By table and id as spelled: the caller matches its log by the spelling the log uses, which a
  // text column keeps.
  const entities = new Map<string, RevokedEntity>();
  const byTable = new Map<string, Set<string>>();
  const addEntity = (entity: RevokedEntity): void => {
    entities.set(JSON.stringify([entity.table, entity.id]), entity);
    const keys = byTable.get(entity.table);
    if (keys === undefined) byTable.set(entity.table, new Set([idKey(entity.id)]));
    else keys.add(idKey(entity.id));
  };
  for (const entity of [...known, ...held.entities]) addEntity(entity);
  const namesProject = projectNamer(
    projectId,
    [...entities.values()],
    await projectPivots(tx, revoked),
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
      `DELETE FROM statebloom_intents WHERE ${conditions.join(' OR ')} ` +
        'RETURNING id, entity_table AS table, entity_id AS entity',
      params.values
    );
    for (const { entity, id, table } of deleted.rows) {
      if (byTable.get(table)?.has(idKey(entity))) addEntity({ id: asEntityId(entity), table });
      intents.push(asIntentId(id));
    }
  }
  const incomplete: string[] = [];
  for (const table of order) {
    const resolution = scopedTables[table];
    // `projectRevocationOrder` only ever emits keys it read out of this same map.
    if (resolution === undefined) continue;
    const params = new Params();
    const rows = inProject(resolution, 'rows', revoked, params);
    await tx.query(`DELETE FROM ${quoteIdent(table)} WHERE ${rows}`, params.values);
    // The project's own are gone, so what goes now may be another project's.
    const others = new Params();
    const loose = mayBeInProject(table, resolution, 'rows', revoked, others);
    if (loose === undefined) continue;
    const gone = await tx.query(
      `DELETE FROM ${quoteIdent(table)} WHERE ${loose} RETURNING true`,
      others.values
    );
    if (gone.rows.length > 0) incomplete.push(table);
  }
  return { entities: [...entities.values()], incomplete, intents, namesProject };
}

/**
 * What a workspace revocation deletes from each table of the application's schema: the column that
 * holds a row's workspace id, or `null` for a table that is not scoped to the workspace, whose rows
 * stay. Supplied by the consumer, so this kernel routine names no app table.
 */
export type RevokeScopedTables = Readonly<Record<string, string | null>>;

/**
 * Delete everything of the workspace: its rows in `statebloom_intents` and in the tables `scopedTables` gives a
 * column for, and the rows of a snapshot being applied.
 */
export async function deleteWorkspace(
  tx: PgliteTransaction,
  workspaceId: WorkspaceId,
  scopedTables: RevokeScopedTables
): Promise<void> {
  await tx.exec(DROP_STAGED_ROWS);
  for (const [table, column] of Object.entries({
    ...scopedTables,
    [INTENTS_TABLE]: 'workspace_id',
  })) {
    if (column === null) continue;
    const params = new Params();
    const ofWorkspace = params.isAnyOf(`${quoteIdent(column)}::text`, [idKey(workspaceId)]);
    await tx.query(`DELETE FROM ${quoteIdent(table)} WHERE ${ofWorkspace}`, params.values);
  }
}
