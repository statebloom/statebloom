// Project revocation of the conflicts held for the user: which of them go with a revoked project, and
// which unsynced entities they tie to it. An id is compared only with the ids of the table it refers to: a
// write names its entity's table, and the table map says what a column refers to.
import {
  asEntityId,
  asIntentId,
  type EntityId,
  type IntentId,
  type ProjectId,
} from '@statebloom/core';
import type { PgliteTransaction } from './engine.js';
import type { RevokeProjectScopedTables, ProjectPivot } from './revoke-delete.js';
import { idKey, rowKey, UUID_KEY } from './id-key.js';
import { isRecord } from './protocol.js';
import { quoteIdent } from './store-tables.js';

/**
 * The creates in the log, of each entity one alone: the newest that the server took or can still take, or
 * else the newest. The user can make a row again in another project, after the create before it was refused or
 * while it was unsent. Only one that `isAccepted` says which project a row of the server with its id is in:
 * until then the row may be one that another client made.
 */
export const NEWEST_CREATES = `(SELECT DISTINCT ON (entity_table, entity_id) entity_table, entity_id, change,
  status = 'confirmed' AS "isAccepted",
  status NOT IN ('queued', 'pending', 'confirmed') AS "isRefused"
  FROM statebloom_intents WHERE op = 'create'
  ORDER BY entity_table, entity_id, "isRefused", created_at DESC) AS created`;

type JsonRecord = Readonly<Record<string, unknown>>;

/** An entity as a revocation names it: its table, and its id as the log or its row spells it. */
export interface RevokedEntity {
  readonly id: EntityId;
  readonly table: string;
}

/** One write as attribution reads it: its entity, and the record that may name a project. */
interface LoggedWrite {
  readonly entity: { readonly id: string; readonly table: string };
  /**
   * The `change` of a create. Of a conflict, the server's row; the user's own `change` is left out: a move
   * into a project that the server refused holds no content of that project.
   */
  readonly record: JsonRecord;
}

/** A stored conflict, by the server's row in its `conflict_snapshot`. */
interface ConflictedWrite extends LoggedWrite {
  /** The intent's id. */
  readonly id: string;
}

/**
 * The projects an id belongs to. More than one when writes disagree about an unsynced entity, and none for a
 * row known to be in no project.
 */
type Owners = Map<string, Set<string>>;

/** {@link Owners} by table. */
type OwnersBy = Map<string, Owners>;

/**
 * What a column's value is: a project id, the id of a row in one of `pivots`, or the same for one
 * of the two keys of an edge table.
 */
type ColumnRef =
  | { readonly kind: 'project' }
  | { readonly kind: 'endpoint' | 'pivot'; readonly pivots: ReadonlyArray<ProjectPivot> };

const ALL_DIGITS = /^\d+$/;
const NO_PROJECTS: ReadonlySet<string> = new Set();

/** The {@link idKey} of a value, or `undefined` for one that cannot be an id. */
function idOf(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value !== '' ? idKey(value) : undefined;
}

interface Columns {
  /** What the columns that `table` itself declares refer to: they alone say which project its rows are in. */
  readonly declared: (table: string) => ReadonlyMap<string, ColumnRef>;
  /**
   * What `column` refers to in a write of `table`: as that table declares it, or, when it does not,
   * as the other tables of the map declare a column of that name. Undefined for a column none
   * declares.
   */
  readonly refOf: (table: string, column: string) => ColumnRef | undefined;
}

const NO_COLUMNS: ReadonlyMap<string, ColumnRef> = new Map();

function columnsOf(scopedTables: RevokeProjectScopedTables): Columns {
  const own = new Map<string, Map<string, ColumnRef>>();
  const byName = new Map<string, ColumnRef>();
  const declare = (table: string, column: string, ref: ColumnRef): void => {
    let columns = own.get(table);
    if (columns === undefined) own.set(table, (columns = new Map()));
    columns.set(column, ref);
    const named = byName.get(column);
    if (named === undefined || ref.kind === 'project') byName.set(column, ref);
    else if (named.kind !== 'project') {
      const kind = named.kind === 'pivot' ? 'pivot' : ref.kind;
      byName.set(column, { kind, pivots: [...named.pivots, ...ref.pivots] });
    }
  };
  for (const [table, resolution] of Object.entries(scopedTables)) {
    if (resolution.kind === 'direct') declare(table, resolution.column, { kind: 'project' });
    if (!('pivot' in resolution)) continue;
    const { pivot } = resolution;
    declare(pivot.table, pivot.projectColumn, { kind: 'project' });
    if (resolution.kind === 'via-pivot') {
      declare(table, resolution.column, { kind: 'pivot', pivots: [pivot] });
    } else {
      for (const column of resolution.columns) {
        declare(table, column, { kind: 'endpoint', pivots: [pivot] });
      }
    }
  }
  return {
    declared: (table) => own.get(table) ?? NO_COLUMNS,
    refOf: (table, column) => own.get(table)?.get(column) ?? byName.get(column),
  };
}

/**
 * Whether `value` under `column` of a write of `table` names the project, by what the column refers
 * to: `isProject` for a project id, `isPivotRow` for a pivot's row. A UUID is unique in every
 * table, so it also counts under any column when it `isOfProject`. So does another string under a
 * column the map does not declare, but not an all-digit value: a priority or a count equals some id
 * by chance.
 */
function names(
  ref: ColumnRef | undefined,
  value: unknown,
  test: {
    readonly isOfProject: (id: string) => boolean;
    readonly isPivotRow: (pivot: ProjectPivot, id: string) => boolean;
    readonly isProject: (id: string) => boolean;
  }
): boolean {
  const id = idOf(value);
  if (id === undefined) return false;
  if (ref?.kind === 'project' && test.isProject(id)) return true;
  if (ref !== undefined && ref.kind !== 'project') {
    if (ref.pivots.some((pivot) => test.isPivotRow(pivot, id))) return true;
  }
  // A UUID's key can be all digits too.
  return (UUID_KEY.test(id) || (ref === undefined && !ALL_DIGITS.test(id))) && test.isOfProject(id);
}

/**
 * The test of a server row that arrives after the revocation, when nothing here ties an id to the
 * project any more: whether a top-level value of it names the project, one of its `entities` or one
 * of its `pivots`' rows (see {@link names}). `entityTable` is the table of the write it answers.
 */
export function projectNamer(
  projectId: ProjectId,
  entities: ReadonlyArray<RevokedEntity>,
  pivots: ReadonlyMap<ProjectPivot, ReadonlyArray<string>>,
  scopedTables: RevokeProjectScopedTables
): (value: unknown, entityTable: string) => boolean {
  const { refOf } = columnsOf(scopedTables);
  const project = idKey(projectId);
  const revoked = new Set([project, ...entities.map(({ id }) => idKey(id))]);
  const rowsOf = new Map<string, Set<string>>();
  for (const [pivot, ids] of pivots) {
    const ofTable = entities.filter(({ table }) => table === pivot.table).map(({ id }) => id);
    rowsOf.set(pivot.table, new Set([...ids, ...ofTable].map(idKey)));
  }
  const test = {
    isOfProject: (id: string) => revoked.has(id),
    isPivotRow: (pivot: ProjectPivot, id: string) => rowsOf.get(pivot.table)?.has(id) === true,
    isProject: (id: string) => id === project,
  };
  return (value, entityTable) =>
    isRecord(value) &&
    Object.entries(value).some(([column, named]) => names(refOf(entityTable, column), named, test));
}

/** One row of an owner query. */
interface OwnerRow {
  /** False for a dependent row that names a pivot with no row here. */
  readonly hasPivot: boolean;
  readonly id: string;
  /** The pivot row a dependent row names; null for a table that carries its project itself. */
  readonly pivot: string | null;
  readonly project: string | null;
}

/**
 * One query per entity table and pivot, each returning the {@link OwnerRow}s of the ids in `$1`,
 * with the table it reads and, for a dependent table, its pivot. They match ids with case, braces
 * and hyphens dropped, which finds every spelling and may find a few other ids too; the caller
 * compares by {@link idOf}. Keyed by query, since a pivot is usually an entry of the map too and
 * yields the same one.
 */
function ownerQueries(
  scopedTables: RevokeProjectScopedTables
): ReadonlyMap<string, { readonly pivot?: ProjectPivot; readonly table: string }> {
  const queries = new Map<string, { pivot?: ProjectPivot; table: string }>();
  const matches = (id: string): string =>
    `translate(lower(${id}::text), '{}-', '') = ANY($1::text[])`;
  const addOwned = (table: string, id: string, project: string): void => {
    queries.set(
      `SELECT ${quoteIdent(id)}::text AS id, ${quoteIdent(project)}::text AS project, NULL::text AS pivot, true AS "hasPivot" ` +
        `FROM ${quoteIdent(table)} WHERE ${matches(quoteIdent(id))}`,
      { table }
    );
  };
  for (const [table, resolution] of Object.entries(scopedTables)) {
    if ('pivot' in resolution) {
      const { idColumn, projectColumn, table: pivotTable } = resolution.pivot;
      addOwned(pivotTable, idColumn, projectColumn);
    }
    if (resolution.kind === 'self') addOwned(table, resolution.idColumn, resolution.idColumn);
    if (resolution.kind === 'direct' && resolution.idColumn !== null) {
      addOwned(table, resolution.idColumn, resolution.column);
    }
    if (resolution.kind === 'via-pivot' && resolution.idColumn !== null) {
      const { pivot } = resolution;
      const id = `d.${quoteIdent(resolution.idColumn)}`;
      const key = `d.${quoteIdent(resolution.column)}`;
      queries.set(
        `SELECT ${id}::text AS id, p.${quoteIdent(pivot.projectColumn)}::text AS project, ` +
          `${key}::text AS pivot, ${key} IS NULL OR p.${quoteIdent(pivot.idColumn)} IS NOT NULL AS "hasPivot" ` +
          `FROM ${quoteIdent(table)} d ` +
          `LEFT JOIN ${quoteIdent(pivot.table)} p ON p.${quoteIdent(pivot.idColumn)} = ${key} ` +
          `WHERE ${matches(id)}`,
        { pivot, table }
      );
    }
  }
  return queries;
}

/** The projects of a row in `by`, which has the row from then on. */
function ownersOf(by: OwnersBy, table: string, id: string): Set<string> {
  let owners = by.get(table);
  if (owners === undefined) by.set(table, (owners = new Map()));
  let projects = owners.get(id);
  if (projects === undefined) owners.set(id, (projects = new Set()));
  return projects;
}

/** Puts a row in `projects`, or in none. */
function addOwners(by: OwnersBy, table: string, id: string, projects: Iterable<string>): void {
  const owners = ownersOf(by, table, id);
  for (const project of projects) owners.add(project);
}

/** All the projects that `told` names; undefined when nothing is known. */
function union(
  told: ReadonlyArray<ReadonlySet<string> | undefined>
): ReadonlySet<string> | undefined {
  const known = told.filter((it) => it !== undefined);
  return known.length === 0 ? undefined : new Set(known.flatMap((it) => [...it]));
}

/**
 * What the project-scoped tables say about `ids`: the projects of their rows, by table, none for a row that is
 * in no project, and the pivot key of each dependent row whose pivot has no row here.
 */
async function syncedOwners(
  tx: PgliteTransaction,
  ids: ReadonlySet<string>,
  scopedTables: RevokeProjectScopedTables
): Promise<{
  dangling: ReadonlyArray<{ id: string; key: string; pivot: ProjectPivot; table: string }>;
  synced: OwnersBy;
}> {
  const synced: OwnersBy = new Map();
  const dangling: Array<{ id: string; key: string; pivot: ProjectPivot; table: string }> = [];
  const loose = [...ids].map((id) => id.toLowerCase().replaceAll(/[{}-]/g, ''));
  for (const [sql, { pivot, table }] of ownerQueries(scopedTables)) {
    for (const row of (await tx.query<OwnerRow>(sql, [loose])).rows) {
      const id = idOf(row.id);
      const project = idOf(row.project);
      const key = idOf(row.pivot);
      if (id === undefined) continue;
      if (project !== undefined) addOwners(synced, table, id, [project]);
      else if (row.hasPivot) ownersOf(synced, table, id);
      else if (pivot !== undefined && key !== undefined) dangling.push({ id, key, pivot, table });
    }
  }
  return { dangling, synced };
}

/** What {@link revokedConflicts} ties to the revoked project. */
export interface RevokedConflicts {
  /**
   * The {@link idKey}s of the rows without a synced row that says so, and that a write puts in another
   * project alone, or in none, by table.
   */
  readonly elsewhere: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Entities whose logged writes go, as the log spells them. */
  readonly entities: ReadonlyArray<RevokedEntity>;
  /** The conflicts whose intents go, whatever their entity. */
  readonly intents: ReadonlyArray<IntentId>;
  /** The {@link idKey}s of the rows without a synced row that a write puts in the project, by table. */
  readonly unsynced: ReadonlyMap<string, ReadonlyArray<string>>;
}

/**
 * Name the conflicts a revocation of `projectId` must not leave readable. One stays only when it is
 * known to be in another project, or in none, and names nothing of this one:
 *
 * - It names this project when a top-level value of the server's row does, as {@link names} says: the
 *   project's id under a project column, the id of one of its rows under a pivot key, and a UUID or
 *   another string that is not a number under any other column too.
 * - It is known to be in another project when its entity belongs to one, or when it is a link and that is
 *   known of its two ends. The entity's row decides. What has no synced row is resolved through the server's rows
 *   in the conflicts, then the creates in `statebloom_intents` that the server accepted: the first that says
 *   decides. A row says so by the columns its own table declares. Only a server's row that says nothing in
 *   those is read by the columns other tables declare.
 * - It is known to be in no project when what decides has NULL for its project or its pivot, or names a pivot
 *   that is in none, and the server's row does not name a pivot of which nothing is known.
 *
 * Everything else cannot be attributed and goes.
 *
 * Returns the entities this resolves to the revoked project without a synced row that says so: those
 * of its conflicts, and of the logged creates that depend on them. The caller revokes their logged writes.
 * Must run before the revocation deletes any row or intent, which is what attribution reads. A no-op when
 * nothing is in conflict.
 */
export async function revokedConflicts(
  tx: PgliteTransaction,
  projectId: ProjectId,
  scopedTables: RevokeProjectScopedTables
): Promise<RevokedConflicts> {
  const conflicts = (
    await tx.query<{ entity: string; id: string; table: string; value: unknown }>(
      `SELECT id, entity_table AS table, entity_id AS entity, conflict_snapshot->'value' AS value
         FROM statebloom_intents WHERE conflict_snapshot IS NOT NULL`
    )
  ).rows.map(({ entity, id, table, value }): ConflictedWrite => ({
    entity: { id: idKey(entity), table },
    id,
    record: isRecord(value) ? value : {},
  }));
  if (conflicts.length === 0) {
    return { elsewhere: new Map(), entities: [], intents: [], unsynced: new Map() };
  }
  const creates = (
    await tx.query<{
      change: JsonRecord;
      id: string;
      isAccepted: boolean;
      isRefused: boolean;
      table: string;
    }>(
      `SELECT entity_table AS table, entity_id AS id, change, "isAccepted", "isRefused" FROM ${NEWEST_CREATES}`
    )
  ).rows.map(({ change, id, isAccepted, isRefused, table }) => ({
    entity: { id: idKey(id), table },
    isAccepted,
    isRefused,
    record: change,
  }));
  const logged = (
    await tx.query<{ id: string; table: string }>(
      'SELECT DISTINCT entity_table AS table, entity_id AS id FROM statebloom_intents'
    )
  ).rows;

  const { declared, refOf } = columnsOf(scopedTables);
  const ids = new Set(logged.map(({ id }) => idKey(id)));
  const addId = (value: unknown): void => {
    const id = idOf(value);
    if (id !== undefined) ids.add(id);
  };
  for (const { record } of conflicts) Object.values(record).forEach(addId);
  for (const { entity, record } of creates) {
    for (const [column, value] of Object.entries(record)) {
      if (refOf(entity.table, column) !== undefined) addId(value);
    }
  }

  const project = idKey(projectId);
  const { dangling, synced } = await syncedOwners(tx, ids, scopedTables);
  const danglingOwners: OwnersBy = new Map();
  const conflictOwners: OwnersBy = new Map();
  const createOwners: OwnersBy = new Map();
  const unansweredOwners: OwnersBy = new Map();
  const refusedOwners: OwnersBy = new Map();
  /** What says which project a row is in, the strongest first. */
  const proof = [synced, danglingOwners, conflictOwners, createOwners];
  /** With what the user means by a create without an answer: it counts for the user's own writes alone. */
  const meant = [...proof, unansweredOwners];
  /** With what the user meant by a create that was refused. */
  const claims = [...meant, refusedOwners];
  type Known = ReadonlySet<string> | undefined;
  /** The projects of the row `id` of `table`, by the first of `by` that has it; undefined when none has. */
  const decide = (by: ReadonlyArray<OwnersBy>, table: string, id: string): Known =>
    scopedTables[table]?.kind === 'self'
      ? new Set([id])
      : by
          .find((owners) => owners.get(table)?.has(id) === true)
          ?.get(table)
          ?.get(id);
  /** The projects that `value` under `ref` puts a row in; undefined when that is not known. */
  const tell = (by: ReadonlyArray<OwnersBy>, ref: ColumnRef, value: unknown): Known => {
    if (value === null) return NO_PROJECTS;
    const id = idOf(value);
    if (id === undefined) return undefined;
    if (ref.kind === 'project') return new Set([id]);
    return union(ref.pivots.map(({ table }) => decide(by, table, id)));
  };
  /** The same for the record of a write, by the columns its table declares. */
  const tellOwn = (by: ReadonlyArray<OwnersBy>, { entity, record }: LoggedWrite): Known =>
    union(
      [...declared(entity.table)].map(([column, ref]) =>
        ref.kind === 'endpoint' ? undefined : tell(by, ref, record[column])
      )
    );
  /** The same by any column that a table declares, for a server's row that leaves its own out. */
  const tellByName = (by: ReadonlyArray<OwnersBy>, { entity, record }: LoggedWrite): Known => {
    const told = union(
      Object.entries(record).map(([column, value]) => {
        const ref = refOf(entity.table, column);
        return ref === undefined || ref.kind === 'endpoint' ? undefined : tell(by, ref, value);
      })
    );
    return told?.size === 0 ? undefined : told;
  };

  const evidence = [
    ...conflicts.map((write) => ({ by: proof, isServers: true, owners: conflictOwners, write })),
    ...creates.map((write) => {
      if (write.isRefused) return { by: claims, isServers: false, owners: refusedOwners, write };
      if (write.isAccepted) return { by: proof, isServers: false, owners: createOwners, write };
      return { by: meant, isServers: false, owners: unansweredOwners, write };
    }),
  ];
  // Project columns first: a pivot row carries one, so the pivot keys then resolve in one pass.
  const dependents = evidence.filter(({ owners, write }) => {
    const told = tellOwn([], write);
    if (told !== undefined) addOwners(owners, write.entity.table, write.entity.id, told);
    return told === undefined;
  });
  const unknown = new Set<string>();
  for (const { id, key, pivot, table } of dangling) {
    const told = decide(proof, pivot.table, key);
    if (told === undefined) unknown.add(rowKey(table, id));
    else addOwners(danglingOwners, table, id, told);
  }
  // Resolved in full before any is added, so the result does not depend on the order of the log.
  const resolved = dependents.map(({ by, isServers, owners, write }) => ({
    entity: write.entity,
    owners,
    told: tellOwn(by, write) ?? (isServers ? tellByName(by, write) : undefined),
  }));
  for (const { entity, owners, told } of resolved) {
    if (told !== undefined) addOwners(owners, entity.table, entity.id, told);
  }
  // A create on no pivot says nothing of a row that names an unknown one since.
  for (const [table, owners] of createOwners) {
    for (const [id, projects] of owners) {
      if (projects.size === 0 && unknown.has(rowKey(table, id))) owners.delete(id);
    }
  }

  const isOf = (by: ReadonlyArray<OwnersBy>, table: string, id: string): boolean =>
    decide(by, table, id)?.has(project) === true;
  const tables = new Set(claims.flatMap((by) => [...by.keys()]));
  const test = {
    isOfProject: (id: string) => id === project || [...tables].some((it) => isOf(claims, it, id)),
    isPivotRow: (pivot: ProjectPivot, id: string) => isOf(claims, pivot.table, id),
    isProject: (id: string) => id === project,
  };
  const isAttributed = ({ entity: { id, table }, record }: LoggedWrite): boolean => {
    const resolution = Object.hasOwn(scopedTables, table) ? scopedTables[table] : undefined;
    // A table the map leaves out has rows of no project.
    if (resolution === undefined || resolution.kind === 'self') return true;
    // Also what the server says of a row that is in no project here.
    if (proof.some((by) => (by.get(table)?.get(id)?.size ?? 0) > 0)) return true;
    const refs = [...declared(table)];
    const isKnown = ([column, ref]: (typeof refs)[number]): boolean =>
      tell(proof, ref, record[column]) !== undefined;
    if (resolution.kind === 'pivot-endpoints') return refs.every(isKnown);
    // In no project, unless the server's row names a pivot that nothing here knows.
    return (
      decide(proof, table, id) !== undefined &&
      refs.every((it) => record[it[0]] === undefined || isKnown(it))
    );
  };
  const goes = (write: LoggedWrite): boolean =>
    !isAttributed(write) ||
    Object.entries(write.record).some(([column, value]) =>
      names(refOf(write.entity.table, column), value, test)
    );

  // An entity whose synced row resolves is the caller's to revoke: it read those rows itself.
  // Nor are the writes of a table the map leaves out: only its conflicts are judged.
  const isUnsyncedHere = ({ id, table }: { id: string; table: string }): boolean =>
    Object.hasOwn(scopedTables, table) &&
    synced.get(table)?.has(idKey(id)) !== true &&
    isOf(meant, table, idKey(id));
  const elsewhere = new Map<string, string[]>();
  const unsynced = new Map<string, string[]>();
  for (const table of tables) {
    const written = [conflictOwners, createOwners].flatMap((by) => [
      ...(by.get(table)?.keys() ?? []),
    ]);
    const loose = written.filter((id) => synced.get(table)?.has(id) !== true);
    elsewhere.set(
      table,
      loose.filter((id) => !isOf(proof, table, id))
    );
    unsynced.set(
      table,
      loose.filter((id) => isOf(proof, table, id))
    );
  }
  return {
    elsewhere,
    entities: logged.filter(isUnsyncedHere).map(({ id, table }) => ({ id: asEntityId(id), table })),
    intents: conflicts.filter(goes).map(({ id }) => asIntentId(id)),
    unsynced,
  };
}
