// Project revocation of the writes held for the user, the quarantined ones and the conflicts: which
// of them go with an evicted project, and which unsynced entities they tie to it. An id is compared
// only with the ids of the table it refers to: a write names its entity's table, and the table map
// says what a column refers to. A quarantined row is `to_jsonb` of an `intents` row that failed the
// row contract, so any column may be missing or of the wrong type. It is read as untrusted JSON and
// never cast in SQL, where one bad value would fail the statement and roll back the whole eviction.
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
import { deleteQuarantinedIntents, readQuarantinedIntents } from './intent/quarantine.js';
import { isRecord } from './protocol.js';
import { quoteIdent } from './store-tables.js';

type JsonRecord = Readonly<Record<string, unknown>>;

/** An entity as an eviction names it: its table, and its id as the log or its row spells it. */
export interface EvictedEntity {
  readonly id: EntityId;
  readonly table: string;
}

/** One write as attribution reads it: its entity, and every record that may name a project. */
interface LoggedWrite {
  /** Undefined for a quarantined row without a usable `entity_table` and `entity_id`. */
  readonly entity: { readonly id: string; readonly table: string } | undefined;
  readonly records: ReadonlyArray<JsonRecord>;
}

/**
 * A stored conflict, by the server's row in its `conflict_snapshot`. The user's own `change` is left
 * out: a move into a project that the server refused holds no content of that project.
 */
interface ConflictedWrite extends LoggedWrite {
  /** The intent's id. */
  readonly id: string;
}

interface QuarantinedWrite extends LoggedWrite {
  /** False only for a row that says it is an edit: a malformed revision may be a create's. */
  readonly create: boolean;
  /** The quarantine entry's id. */
  readonly id: number;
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

function quarantinedWrite(id: number, row: JsonRecord): QuarantinedWrite {
  const { change, conflict_snapshot: snapshot, entity_table: table } = row;
  const revision = row['expected_revision'];
  const entity = idOf(row['entity_id']);
  return {
    create: !(typeof revision === 'number' && revision > 0),
    entity: entity === undefined || typeof table !== 'string' ? undefined : { id: entity, table },
    id,
    records: [change, isRecord(snapshot) ? snapshot['value'] : undefined].filter(isRecord),
  };
}

/**
 * What `column` refers to in a write of `table`: as that table declares it, or, when it does not,
 * as the other tables of the map declare a column of that name. Undefined for a column none
 * declares.
 */
type ResolveColumn = (table: string | undefined, column: string) => ColumnRef | undefined;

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
  return (table, column) =>
    (table === undefined ? undefined : own.get(table)?.get(column)) ?? byName.get(column);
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
interface OwnerRow {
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
      `SELECT ${quoteIdent(id)}::text AS id, ${quoteIdent(project)}::text AS project, NULL::text AS pivot ` +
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
          `${key}::text AS pivot FROM ${quoteIdent(table)} d ` +
          `LEFT JOIN ${quoteIdent(pivot.table)} p ON p.${quoteIdent(pivot.idColumn)} = ${key} ` +
          `WHERE ${matches(id)}`,
        { pivot, table }
      );
    }
  }
  return queries;
}

function addOwner(by: OwnersBy, table: string, id: string, project: string): void {
  let owners = by.get(table);
  if (owners === undefined) by.set(table, (owners = new Map()));
  const projects = owners.get(id);
  if (projects === undefined) owners.set(id, new Set([project]));
  else projects.add(project);
}

/**
 * What the project-scoped tables say about `ids`: the projects of the rows with one, by table, and
 * the pivot key of each dependent row whose pivot has no row (or no project) here.
 */
async function syncedOwners(
  tx: PgliteTransaction,
  ids: ReadonlySet<string>,
  scopedTables: EvictProjectScopedTables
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
      if (project !== undefined) addOwner(synced, table, id, project);
      else if (pivot !== undefined && key !== undefined) dangling.push({ id, key, pivot, table });
    }
  }
  return { dangling, synced };
}

/** What {@link evictHeldWrites} ties to the evicted project. */
export interface HeldWritesEvicted {
  /** Entities whose logged writes go, as the log spells them. */
  readonly entities: ReadonlyArray<EvictedEntity>;
  /** The conflicts whose intents go, whatever their entity. */
  readonly intents: ReadonlyArray<IntentId>;
  /** The {@link idKey}s of the rows without a synced row that a write puts in the project, by table. */
  readonly unsynced: ReadonlyMap<string, ReadonlyArray<string>>;
}

/**
 * Delete the quarantined rows an eviction of `projectId` must not leave readable, and name the
 * conflicts it must not. Both are judged alike: one stays only when it is attributable to another
 * project and names nothing of this one:
 *
 * - It names this project when its entity is in it, or when a top-level value of its `change` or of
 * its
 *   conflict snapshot's `value` does, as {@link names} says: the project's id under a project column,
 *   the id of one of its rows under a pivot key, and a UUID or another string that is not a number
 *   under any other column too.
 * - It is attributable to another project when its entity belongs to one (so an edit whose `change`
 *   names no project is judged by its entity), when a project column names one, or when a pivot key
 *   names a row of one. The entity's row decides. What has no synced row is resolved through the
 *   server's rows in the conflicts, then the unsynced creates in `intents`, then the quarantined
 *   creates, then the quarantined edits: the first that names a project decides, so a move that was
 *   never sent does not change whose entity it is.
 *
 * Everything else, malformed rows included, cannot be attributed and goes.
 *
 * Returns the entities this resolves to the evicted project without a synced row that says so: those
 * of its quarantined creates and its conflicts, and of the logged creates that depend on them (a
 * comment on a quarantined task). The caller evicts their logged writes, which nothing ties to the
 * project once the quarantined row is gone. Must run before the eviction deletes any row or intent,
 * which is what attribution reads. A no-op when nothing is quarantined or in conflict.
 */
export async function evictHeldWrites(
  tx: PgliteTransaction,
  projectId: ProjectId,
  scopedTables: EvictProjectScopedTables
): Promise<HeldWritesEvicted> {
  const rows = await readQuarantinedIntents(tx);
  const conflicts = (
    await tx.query<{ entity: string; id: string; table: string; value: unknown }>(
      `SELECT id, entity_table AS table, entity_id AS entity, conflict_snapshot->'value' AS value
         FROM intents WHERE conflict_snapshot IS NOT NULL`
    )
  ).rows.map(({ entity, id, table, value }): ConflictedWrite => ({
    entity: { id: idKey(entity), table },
    id,
    records: [value].filter(isRecord),
  }));
  if (rows.length === 0 && conflicts.length === 0) {
    return { entities: [], intents: [], unsynced: new Map() };
  }
  const quarantined = rows.map(({ id, intent }) => quarantinedWrite(id, intent));
  const creates = (
    await tx.query<{ change: unknown; id: string; table: string }>(
      `SELECT entity_table AS table, entity_id AS id, change FROM intents WHERE expected_revision = 0`
    )
  ).rows.map(({ change, id, table }): LoggedWrite => ({
    entity: { id: idKey(id), table },
    records: [change].filter(isRecord),
  }));
  const logged = (
    await tx.query<{ id: string; table: string }>(
      'SELECT DISTINCT entity_table AS table, entity_id AS id FROM intents'
    )
  ).rows;

  const columnRef = columnResolver(scopedTables);
  const ids = new Set(logged.map(({ id }) => idKey(id)));
  const addId = (value: unknown): void => {
    const id = idOf(value);
    if (id !== undefined) ids.add(id);
  };
  for (const { entity, records } of [...quarantined, ...conflicts]) {
    addId(entity?.id);
    for (const record of records) Object.values(record).forEach(addId);
  }
  for (const { entity, records } of creates) {
    for (const record of records) {
      for (const [column, value] of Object.entries(record)) {
        if (columnRef(entity?.table, column) !== undefined) addId(value);
      }
    }
  }

  const project = idKey(projectId);
  const { dangling, synced } = await syncedOwners(tx, ids, scopedTables);
  const knownProjects = new Set(
    [...synced.values()].flatMap((owners) => [...owners.values()].flatMap((of) => [...of]))
  );
  const danglingOwners: OwnersBy = new Map();
  /** What the writes say, the strongest first. */
  const evidence: ReadonlyArray<{ owners: OwnersBy; writes: ReadonlyArray<LoggedWrite> }> = [
    { owners: new Map(), writes: conflicts },
    { owners: new Map(), writes: creates },
    { owners: new Map(), writes: quarantined.filter((write) => write.create) },
    { owners: new Map(), writes: quarantined.filter((write) => !write.create) },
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
  // Project ids are strings, so any string names a project, one with no row here included. A number
  // does when it is the id of a project known here (an integer project column); else it is malformed.
  const projectNamed = (value: unknown): string | undefined => {
    const id = idOf(value);
    if (id === undefined || typeof value === 'string') return id;
    return id === project || knownProjects.has(id) ? id : undefined;
  };

  // Project columns first: a pivot row carries one, so the pivot keys then resolve in one pass.
  for (const { owners, writes } of evidence) {
    // The log's own creates passed the row contract, and a conflict holds the server's row, so a
    // number there is a project's id.
    const nameOf = writes === creates || writes === conflicts ? idOf : projectNamed;
    for (const { entity, records } of writes) {
      if (entity === undefined) continue;
      for (const [column, value] of records.flatMap((record) => Object.entries(record))) {
        if (columnRef(entity.table, column)?.kind !== 'project') continue;
        const named = nameOf(value);
        if (named !== undefined) addOwner(owners, entity.table, entity.id, named);
      }
    }
  }
  for (const { id, key, pivot, table } of dangling) {
    for (const owner of resolve(pivot.table, key)) addOwner(danglingOwners, table, id, owner);
  }
  // Resolved in full before any is added, so the result does not depend on the order of the log.
  const dependents = evidence.flatMap(({ owners, writes }) =>
    writes.flatMap(({ entity, records }) =>
      entity === undefined
        ? []
        : records
            .flatMap((record) => Object.entries(record))
            .flatMap(([column, value]) => {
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
  const projectsOf = ({ entity }: LoggedWrite): ReadonlySet<string> =>
    entity === undefined ? NO_PROJECTS : resolve(entity.table, entity.id);
  const isAttributed = (write: LoggedWrite): boolean => {
    const table = write.entity?.table;
    return (
      projectsOf(write).size > 0 ||
      write.records.some(
        (record) =>
          Object.entries(record).some(([column, value]) => {
            const ref = columnRef(table, column);
            if (ref?.kind === 'project') return projectNamed(value) !== undefined;
            return ref?.kind === 'pivot' && resolvePivot(ref, value).size > 0;
          }) ||
          edges.some((edge) =>
            edge.every((column) => resolvePivot(columnRef(table, column), record[column]).size > 0)
          )
      )
    );
  };
  const goes = (write: LoggedWrite): boolean =>
    !isAttributed(write) ||
    write.records.some((record) =>
      Object.entries(record).some(([column, value]) =>
        names(columnRef(write.entity?.table, column), value, test)
      )
    );
  await deleteQuarantinedIntents(
    tx,
    quarantined.filter((write) => projectsOf(write).has(project) || goes(write)).map(({ id }) => id)
  );

  // As the log spells them, since the caller matches them against it. An entity whose synced row
  // resolves is the caller's to evict: it read those rows itself.
  const spelled = [
    ...logged,
    ...rows.flatMap(({ intent: { entity_id: id, entity_table: table } }) =>
      typeof id === 'string' && typeof table === 'string' ? [{ id, table }] : []
    ),
  ];
  const isUnsyncedHere = ({ id, table }: { id: string; table: string }): boolean =>
    synced.get(table)?.has(idKey(id)) !== true && resolve(table, idKey(id)).has(project);
  const unsynced = new Map(
    [...tables].map((table) => {
      const written = evidence.flatMap(({ owners }) => [...(owners.get(table)?.keys() ?? [])]);
      return [table, written.filter((id) => isUnsyncedHere({ id, table }))] as const;
    })
  );
  return {
    entities: spelled
      .filter(isUnsyncedHere)
      .map(({ id, table }) => ({ id: asEntityId(id), table })),
    intents: conflicts.filter(goes).map(({ id }) => asIntentId(id)),
    unsynced,
  };
}
