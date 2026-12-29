// Project revocation of the conflicts held for the user: which of them go with an evicted project, and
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
import type { EvictProjectScopedTables, ProjectPivot } from './evict.js';
import { idKey, UUID_KEY } from './id-key.js';
import { isRecord } from './protocol.js';
import { quoteIdent } from './store-tables.js';

/**
 * The creates in the log, of each entity the newest one alone. The user can make a row again in another
 * project, after the create before it was refused or while it was unsent.
 */
export const NEWEST_CREATES = `(SELECT DISTINCT ON (entity_table, entity_id) entity_table, entity_id, change
  FROM intents WHERE op = 'create' ORDER BY entity_table, entity_id, ts DESC) AS created`;

type JsonRecord = Readonly<Record<string, unknown>>;

/** An entity as an eviction names it: its table, and its id as the log or its row spells it. */
export interface EvictedEntity {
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

/** The projects an id belongs to. More than one when writes disagree about an unsynced entity. */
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

/**
 * What `column` refers to in a write of `table`: as that table declares it, or, when it does not,
 * as the other tables of the map declare a column of that name. Undefined for a column none
 * declares.
 */
type ResolveColumn = (table: string, column: string) => ColumnRef | undefined;

function columnResolver(scopedTables: EvictProjectScopedTables): ResolveColumn {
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
  return (table, column) => own.get(table)?.get(column) ?? byName.get(column);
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
 * The test of a server row that arrives after the eviction, when nothing here ties an id to the
 * project any more: whether a top-level value of it names the project, one of its `entities` or one
 * of its `pivots`' rows (see {@link names}). `entityTable` is the table of the write it answers.
 */
export function projectNamer(
  projectId: ProjectId,
  entities: ReadonlyArray<EvictedEntity>,
  pivots: ReadonlyMap<ProjectPivot, ReadonlyArray<string>>,
  scopedTables: EvictProjectScopedTables
): (value: unknown, entityTable: string) => boolean {
  const columnRef = columnResolver(scopedTables);
  const project = idKey(projectId);
  const evicted = new Set([project, ...entities.map(({ id }) => idKey(id))]);
  const rowsOf = new Map<string, Set<string>>();
  for (const [pivot, ids] of pivots) {
    const ofTable = entities.filter(({ table }) => table === pivot.table).map(({ id }) => id);
    rowsOf.set(pivot.table, new Set([...ids, ...ofTable].map(idKey)));
  }
  const test = {
    isOfProject: (id: string) => evicted.has(id),
    isPivotRow: (pivot: ProjectPivot, id: string) => rowsOf.get(pivot.table)?.has(id) === true,
    isProject: (id: string) => id === project,
  };
  return (value, entityTable) =>
    isRecord(value) &&
    Object.entries(value).some(([column, named]) =>
      names(columnRef(entityTable, column), named, test)
    );
}

/** One row of an owner query. */
export interface OwnerRow {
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
  scopedTables: EvictProjectScopedTables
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

function addOwner(by: OwnersBy, table: string, id: string, project: string): void {
  ownersOf(by, table, id).add(project);
}

/**
 * What the project-scoped tables say about `ids`: the projects of their rows, by table, none for a row that is
 * in no project, and the pivot key of each dependent row whose pivot has no row here.
 */
async function syncedOwners(
  reads: ConflictReads,
  ids: ReadonlySet<string>
): Promise<{
  dangling: ReadonlyArray<{ id: string; key: string; pivot: ProjectPivot; table: string }>;
  synced: OwnersBy;
}> {
  const synced: OwnersBy = new Map();
  const dangling: Array<{ id: string; key: string; pivot: ProjectPivot; table: string }> = [];
  const loose = [...ids].map((id) => id.toLowerCase().replaceAll(/[{}-]/g, ''));
  for (const { pivot, rows, table } of await reads.owners(loose)) {
    for (const row of rows) {
      const id = idOf(row.id);
      const project = idOf(row.project);
      const key = idOf(row.pivot);
      if (id === undefined) continue;
      if (project !== undefined) addOwner(synced, table, id, project);
      else if (row.hasPivot) ownersOf(synced, table, id);
      else if (pivot !== undefined && key !== undefined) dangling.push({ id, key, pivot, table });
    }
  }
  return { dangling, synced };
}

/** What {@link evictedConflicts} ties to the evicted project. */
export interface EvictedConflicts {
  /**
   * The {@link idKey}s of the rows without a synced row that says so, and that a write puts in another
   * project alone, by table.
   */
  readonly elsewhere: ReadonlyMap<string, ReadonlyArray<string>>;
  /** Entities whose logged writes go, as the log spells them. */
  readonly entities: ReadonlyArray<EvictedEntity>;
  /** The conflicts whose intents go, whatever their entity. */
  readonly intents: ReadonlyArray<IntentId>;
  /** The {@link idKey}s of the rows without a synced row that a write puts in the project, by table. */
  readonly unsynced: ReadonlyMap<string, ReadonlyArray<string>>;
}

/**
 * Name the conflicts an eviction of `projectId` must not leave readable. One stays only when it is
 * attributable to another project and names nothing of this one:
 *
 * - It names this project when a top-level value of the server's row does, as {@link names} says: the
 *   project's id under a project column, the id of one of its rows under a pivot key, and a UUID or
 *   another string that is not a number under any other column too.
 * - It is attributable to another project when its entity belongs to one, or when it is a link whose two
 *   ends do. The entity's row decides. What has no synced row is resolved through the server's rows in the
 *   conflicts, then the unsynced creates in `intents`: the first that names a project decides.
 *
 * Everything else cannot be attributed and goes.
 *
 * Returns the entities this resolves to the evicted project without a synced row that says so: those
 * of its conflicts, and of the logged creates that depend on them. The caller evicts their logged writes.
 * Must run before the eviction deletes any row or intent, which is what attribution reads. A no-op when
 * nothing is in conflict.
 */
export async function evictedConflicts(
  tx: PgliteTransaction,
  projectId: ProjectId,
  scopedTables: EvictProjectScopedTables
): Promise<EvictedConflicts> {
  return decideConflicts(sqlReads(tx, scopedTables), projectId, scopedTables);
}

/** Spike (#1019): what {@link decideConflicts} reads of the store, so an engine without SQL can give it. */
export interface ConflictReads {
  conflicts(): Promise<
    ReadonlyArray<{ entity: string; id: string; table: string; value: unknown }>
  >;
  /** {@link NEWEST_CREATES}. */
  creates(): Promise<ReadonlyArray<{ change: JsonRecord; id: string; table: string }>>;
  logged(): Promise<ReadonlyArray<{ id: string; table: string }>>;
  /** What {@link ownerQueries} return for ids with case, braces and hyphens dropped. */
  owners(loose: ReadonlyArray<string>): Promise<
    ReadonlyArray<{
      readonly pivot?: ProjectPivot | undefined;
      readonly rows: ReadonlyArray<OwnerRow>;
      readonly table: string;
    }>
  >;
}

function sqlReads(tx: PgliteTransaction, scopedTables: EvictProjectScopedTables): ConflictReads {
  return {
    conflicts: async () =>
      (
        await tx.query<{ entity: string; id: string; table: string; value: unknown }>(
          `SELECT id, entity_table AS "table", entity_id AS entity, conflict_snapshot->'value' AS value
             FROM intents WHERE conflict_snapshot IS NOT NULL`
        )
      ).rows,
    creates: async () =>
      (
        await tx.query<{ change: JsonRecord; id: string; table: string }>(
          `SELECT entity_table AS "table", entity_id AS id, change FROM ${NEWEST_CREATES}`
        )
      ).rows,
    logged: async () =>
      (
        await tx.query<{ id: string; table: string }>(
          'SELECT DISTINCT entity_table AS "table", entity_id AS id FROM intents'
        )
      ).rows,
    async owners(loose) {
      const found = [];
      for (const [sql, { pivot, table }] of ownerQueries(scopedTables)) {
        found.push({ pivot, rows: (await tx.query<OwnerRow>(sql, [loose])).rows, table });
      }
      return found;
    },
  };
}

export async function decideConflicts(
  reads: ConflictReads,
  projectId: ProjectId,
  scopedTables: EvictProjectScopedTables
): Promise<EvictedConflicts> {
  const conflicts = (await reads.conflicts()).map(({ entity, id, table, value }): ConflictedWrite => ({
    entity: { id: idKey(entity), table },
    id,
    record: isRecord(value) ? value : {},
  }));
  if (conflicts.length === 0) {
    return { elsewhere: new Map(), entities: [], intents: [], unsynced: new Map() };
  }
  const creates = (await reads.creates()).map(({ change, id, table }): LoggedWrite => ({
    entity: { id: idKey(id), table },
    record: change,
  }));
  const logged = await reads.logged();

  const columnRef = columnResolver(scopedTables);
  const ids = new Set(logged.map(({ id }) => idKey(id)));
  const addId = (value: unknown): void => {
    const id = idOf(value);
    if (id !== undefined) ids.add(id);
  };
  for (const { record } of conflicts) Object.values(record).forEach(addId);
  for (const { entity, record } of creates) {
    for (const [column, value] of Object.entries(record)) {
      if (columnRef(entity.table, column) !== undefined) addId(value);
    }
  }

  const project = idKey(projectId);
  const { dangling, synced } = await syncedOwners(reads, ids);
  const danglingOwners: OwnersBy = new Map();
  /** What the writes say, the strongest first. */
  const evidence: ReadonlyArray<{ owners: OwnersBy; writes: ReadonlyArray<LoggedWrite> }> = [
    { owners: new Map(), writes: conflicts },
    { owners: new Map(), writes: creates },
  ];
  const strongestFirst = [synced, danglingOwners, ...evidence.map(({ owners }) => owners)];
  /** The projects of the row `id` of `table`; empty when nothing here says. */
  const resolve = (table: string, id: string): ReadonlySet<string> => {
    if (scopedTables[table]?.kind === 'self') return new Set([id]);
    const decides = strongestFirst.find((by) => by.get(table)?.has(id) === true);
    return decides?.get(table)?.get(id) ?? NO_PROJECTS;
  };
  /** The projects of the pivot row a value under `ref` names; empty when none is known. */
  const resolvePivot = (ref: ColumnRef | undefined, value: unknown): ReadonlySet<string> => {
    const id = idOf(value);
    if (id === undefined || ref === undefined || ref.kind === 'project') return NO_PROJECTS;
    return new Set(ref.pivots.flatMap(({ table }) => [...resolve(table, id)]));
  };

  // Project columns first: a pivot row carries one, so the pivot keys then resolve in one pass.
  for (const { owners, writes } of evidence) {
    for (const { entity, record } of writes) {
      for (const [column, value] of Object.entries(record)) {
        if (columnRef(entity.table, column)?.kind !== 'project') continue;
        const named = idOf(value);
        if (named !== undefined) addOwner(owners, entity.table, entity.id, named);
      }
    }
  }
  for (const { id, key, pivot, table } of dangling) {
    for (const owner of resolve(pivot.table, key)) addOwner(danglingOwners, table, id, owner);
  }
  // Resolved in full before any is added, so the result does not depend on the order of the log.
  const dependents = evidence.flatMap(({ owners, writes }) =>
    writes.flatMap(({ entity, record }) =>
      Object.entries(record).flatMap(([column, value]) => {
        const ref = columnRef(entity.table, column);
        const projects = ref?.kind === 'pivot' ? resolvePivot(ref, value) : NO_PROJECTS;
        return [...projects].map((owner) => ({ entity, owner, owners }));
      })
    )
  );
  for (const { entity, owner, owners } of dependents) {
    addOwner(owners, entity.table, entity.id, owner);
  }

  const tables = new Set(strongestFirst.flatMap((by) => [...by.keys()]));
  const test = {
    isOfProject: (id: string) =>
      id === project || [...tables].some((table) => resolve(table, id).has(project)),
    isPivotRow: (pivot: ProjectPivot, id: string) => resolve(pivot.table, id).has(project),
    isProject: (id: string) => id === project,
  };
  const edges = Object.values(scopedTables).flatMap((resolution) =>
    resolution.kind === 'pivot-endpoints' ? [resolution.columns] : []
  );
  const isAttributed = ({ entity: { id, table }, record }: LoggedWrite): boolean =>
    // A table the map leaves out has rows of no project.
    !Object.hasOwn(scopedTables, table) ||
    scopedTables[table]?.kind === 'self' ||
    // Also what the server says of a row that is in no project here.
    strongestFirst.some((by) => (by.get(table)?.get(id)?.size ?? 0) > 0) ||
    edges.some((edge) =>
      edge.every((column) => resolvePivot(columnRef(table, column), record[column]).size > 0)
    );
  const goes = (write: LoggedWrite): boolean =>
    !isAttributed(write) ||
    Object.entries(write.record).some(([column, value]) =>
      names(columnRef(write.entity.table, column), value, test)
    );

  // An entity whose synced row resolves is the caller's to evict: it read those rows itself.
  // Nor are the writes of a table the map leaves out: only its conflicts are judged.
  const isUnsyncedHere = ({ id, table }: { id: string; table: string }): boolean =>
    Object.hasOwn(scopedTables, table) &&
    synced.get(table)?.has(idKey(id)) !== true &&
    resolve(table, idKey(id)).has(project);
  const elsewhere = new Map<string, string[]>();
  const unsynced = new Map<string, string[]>();
  for (const table of tables) {
    const written = evidence.flatMap(({ owners }) => [...(owners.get(table)?.keys() ?? [])]);
    const loose = written.filter((id) => synced.get(table)?.has(id) !== true);
    elsewhere.set(
      table,
      loose.filter((id) => !resolve(table, id).has(project))
    );
    unsynced.set(
      table,
      loose.filter((id) => resolve(table, id).has(project))
    );
  }
  return {
    elsewhere,
    entities: logged.filter(isUnsyncedHere).map(({ id, table }) => ({ id: asEntityId(id), table })),
    intents: conflicts.filter(goes).map(({ id }) => asIntentId(id)),
    unsynced,
  };
}
