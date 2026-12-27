// Project revocation of the writes held for the user, the quarantined ones and the conflicts: which of
// them go with an evicted project, and which unsynced entities they tie to it. A quarantined row is `to_jsonb` of an `intents` row that
// failed the row contract, so any column may be missing, renamed or of the wrong type. It is read as
// untrusted JSON and never cast in SQL, where one bad value would fail the statement and roll back
// the whole eviction.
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

type JsonRecord = Readonly<Record<string, unknown>>;

/** One write as attribution reads it: its entity, and every record that may name a project. */
interface LoggedWrite {
  readonly entity: string | undefined;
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

/**
 * The projects an id belongs to. More than one when writes disagree about an unsynced entity, or
 * when the id is not a UUID and names an entity of more than one table.
 */
type Owners = Map<string, Set<string>>;

/** The project-scoped columns a write can name its project by, from the table map. */
interface AttributionColumns {
  /** Every column below, and the row's own `entity_id`: the columns that hold ids. */
  readonly declared: ReadonlySet<string>;
  /** Project columns: the value is a project id. */
  readonly direct: ReadonlySet<string>;
  /** An edge table's two pivot keys. */
  readonly edges: ReadonlyArray<readonly [string, string]>;
  /** Foreign keys into a pivot, an edge table's excluded: the value is a pivot row's id. */
  readonly pivotKeys: ReadonlySet<string>;
}

/** One row of an owner query. */
interface OwnerRow {
  readonly id: string;
  /** The pivot row a dependent row names; null for a table that carries its project itself. */
  readonly pivot: string | null;
  readonly project: string | null;
}

/**
 * The columns of an `intents` row that are about the write and never name its project. A store with
 * integer ids would otherwise match a project against a revision or a timestamp.
 */
const BOOKKEEPING_COLUMNS: ReadonlySet<string> = new Set([
  'audit_label',
  'entity_table',
  'expected_revision',
  'id',
  'server_revision',
  'status',
  'ts',
  'workspace_id',
]);

/** The {@link idKey} of a value, or `undefined` for one that cannot be an id. */
function idOf(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value !== '' ? idKey(value) : undefined;
}

function quarantinedWrite(id: number, row: JsonRecord): QuarantinedWrite {
  const snapshot = row['conflict_snapshot'];
  const revision = row['expected_revision'];
  return {
    create: !(typeof revision === 'number' && revision > 0),
    entity: idOf(row['entity_id']),
    id,
    records: [
      Object.fromEntries(
        Object.entries(row).filter(([column]) => !BOOKKEEPING_COLUMNS.has(column))
      ),
      row['change'],
      isRecord(snapshot) ? snapshot['value'] : undefined,
    ].filter(isRecord),
  };
}

function attributionColumns(scopedTables: EvictProjectScopedTables): AttributionColumns {
  const direct = new Set<string>();
  const pivotKeys = new Set<string>();
  const edges: Array<readonly [string, string]> = [];
  for (const resolution of Object.values(scopedTables)) {
    if (resolution.kind === 'direct') direct.add(resolution.column);
    if (resolution.kind === 'via-pivot') pivotKeys.add(resolution.column);
    if (resolution.kind === 'pivot-endpoints') edges.push(resolution.columns);
    if (resolution.kind === 'via-pivot' || resolution.kind === 'pivot-endpoints') {
      direct.add(resolution.pivot.projectColumn);
    }
  }
  const declared = new Set(['entity_id', ...direct, ...pivotKeys, ...edges.flat()]);
  return { declared, direct, edges, pivotKeys };
}

/**
 * The id that `value` under `column` counts as when a write is searched for a project's ids. An
 * all-digit one counts only under a declared column: with integer ids a priority or a count equals
 * some project's id by chance.
 */
function idUnder(columns: AttributionColumns, column: string, value: unknown): string | undefined {
  const id = idOf(value);
  if (id === undefined) return undefined;
  // A UUID's key can be all digits too.
  return /^\d+$/.test(id) && !UUID_KEY.test(id) && !columns.declared.has(column) ? undefined : id;
}

/**
 * The test of a server row that arrives after the eviction, when nothing here ties an id to the
 * project any more: whether a top-level value is the project's id, one of its `entities`, or under a
 * pivot key one of its `pivots`' rows.
 */
export function projectNamer(
  project: ProjectId,
  entities: ReadonlyArray<EntityId>,
  pivots: ReadonlyMap<ProjectPivot, ReadonlyArray<string>>,
  scopedTables: EvictProjectScopedTables
): (value: unknown) => boolean {
  const columns = attributionColumns(scopedTables);
  const evicted = new Set([project, ...entities].map(idKey));
  const rowsUnder = new Map(
    [...pivotsByColumn(scopedTables)].map(([column, named]) => [
      column,
      new Set(named.flatMap((pivot) => pivots.get(pivot) ?? []).map(idKey)),
    ])
  );
  return (value) =>
    isRecord(value) &&
    Object.entries(value).some(([column, named]) => {
      const id = idUnder(columns, column, named);
      return id !== undefined && (evicted.has(id) || rowsUnder.get(column)?.has(id) === true);
    });
}

/**
 * One query per entity table and pivot, each returning the {@link OwnerRow}s of the ids in `$1`;
 * `pivots` maps those that read a pivot to its table, and `dependents` those that read a dependent
 * table to its pivot. They match ids with case, braces and hyphens dropped, which finds every
 * spelling and may find a few other ids too; the caller compares by {@link idOf}. Keyed by query,
 * since a pivot is usually an entry of the map too and yields the same one.
 */
function ownerQueries(scopedTables: EvictProjectScopedTables): {
  dependents: ReadonlyMap<string, ProjectPivot>;
  pivots: ReadonlyMap<string, string>;
  queries: ReadonlySet<string>;
} {
  const dependents = new Map<string, ProjectPivot>();
  const pivots = new Map<string, string>();
  const queries = new Set<string>();
  const matches = (id: string): string =>
    `translate(lower(${id}::text), '{}-', '') = ANY($1::text[])`;
  const owned = (table: string, id: string, project: string): string =>
    `SELECT "${id}"::text AS id, "${project}"::text AS project, NULL::text AS pivot ` +
    `FROM "${table}" WHERE ${matches(`"${id}"`)}`;
  const addPivot = (pivot: ProjectPivot): void => {
    const query = owned(pivot.table, pivot.idColumn, pivot.projectColumn);
    pivots.set(query, pivot.table);
    queries.add(query);
  };
  for (const [table, resolution] of Object.entries(scopedTables)) {
    switch (resolution.kind) {
      case 'self':
        queries.add(owned(table, resolution.idColumn, resolution.idColumn));
        break;
      case 'direct':
        if (resolution.idColumn !== null) {
          queries.add(owned(table, resolution.idColumn, resolution.column));
        }
        break;
      case 'via-pivot': {
        const { column, idColumn, pivot } = resolution;
        addPivot(pivot);
        if (idColumn !== null) {
          const query =
            `SELECT d."${idColumn}"::text AS id, p."${pivot.projectColumn}"::text AS project, ` +
            `d."${column}"::text AS pivot FROM "${table}" d ` +
            `LEFT JOIN "${pivot.table}" p ON p."${pivot.idColumn}" = d."${column}" ` +
            `WHERE ${matches(`d."${idColumn}"`)}`;
          dependents.set(query, pivot);
          queries.add(query);
        }
        break;
      }
      case 'pivot-endpoints':
        addPivot(resolution.pivot);
        break;
    }
  }
  return { dependents, pivots, queries };
}

/** {@link Owners} by table or column. */
type OwnersBy = Map<string, Owners>;

function ownersOf(by: OwnersBy, name: string): Owners {
  let owners = by.get(name);
  if (owners === undefined) by.set(name, (owners = new Map()));
  return owners;
}

function addOwner(owners: Owners, id: string, project: string): void {
  const projects = owners.get(id);
  if (projects === undefined) owners.set(id, new Set([project]));
  else projects.add(project);
}

/**
 * What the project-scoped tables say about `ids`: the projects of those whose row resolves to one,
 * in any table (`synced`) and in each pivot table (`pivotRows`), and the pivot key of each dependent
 * row whose pivot has no row (or no project) here.
 */
async function syncedOwners(
  tx: PgliteTransaction,
  ids: ReadonlySet<string>,
  scopedTables: EvictProjectScopedTables
): Promise<{
  dangling: ReadonlyArray<{ id: string; key: string; pivot: ProjectPivot }>;
  pivotRows: OwnersBy;
  synced: Owners;
}> {
  const synced: Owners = new Map();
  const pivotRows: OwnersBy = new Map();
  const dangling: Array<{ id: string; key: string; pivot: ProjectPivot }> = [];
  const loose = [...ids].map((id) => id.toLowerCase().replaceAll(/[{}-]/g, ''));
  const { dependents, pivots, queries } = ownerQueries(scopedTables);
  for (const sql of queries) {
    const pivotTable = pivots.get(sql);
    const pivot = dependents.get(sql);
    for (const row of (await tx.query<OwnerRow>(sql, [loose])).rows) {
      const id = idOf(row.id);
      const project = idOf(row.project);
      const key = idOf(row.pivot);
      if (id === undefined) continue;
      if (project !== undefined) {
        addOwner(synced, id, project);
        if (pivotTable !== undefined) addOwner(ownersOf(pivotRows, pivotTable), id, project);
      } else if (pivot !== undefined && key !== undefined) dangling.push({ id, key, pivot });
    }
  }
  return { dangling, pivotRows, synced };
}

const NO_PROJECTS: ReadonlySet<string> = new Set();

/** The pivots each pivot key column may name a row of. */
function pivotsByColumn(
  scopedTables: EvictProjectScopedTables
): ReadonlyMap<string, ReadonlyArray<ProjectPivot>> {
  const pivots = new Map<string, ProjectPivot[]>();
  for (const resolution of Object.values(scopedTables)) {
    if (!('pivot' in resolution)) continue;
    const keys = resolution.kind === 'via-pivot' ? [resolution.column] : resolution.columns;
    for (const key of keys) pivots.set(key, [...(pivots.get(key) ?? []), resolution.pivot]);
  }
  return pivots;
}

/** What {@link evictHeldWrites} ties to the evicted project. */
export interface HeldWritesEvicted {
  /** Entities whose logged writes go, as the log spells them. */
  readonly entities: ReadonlyArray<EntityId>;
  /** The conflicts whose intents go, whatever their entity. */
  readonly intents: ReadonlyArray<IntentId>;
  /**
   * The {@link idKey}s of the unsynced entities that a write puts in the project under a pivot's
   * project column, by that column. An id in `entities` alone may be of a table that is no pivot.
   */
  readonly pivots: ReadonlyMap<string, ReadonlyArray<string>>;
}

/**
 * Delete the quarantined rows an eviction of `projectId` must not leave readable, and name the
 * conflicts it must not. Both are judged alike: one stays only when it is attributable to another
 * project and names nothing of this one:
 *
 * - It names this project when a top-level value of the row, of its `change` or of its conflict
 *   snapshot's `value` is the project's id or the id of one of its entities. A string counts under
 *   any column but the row's bookkeeping ones (revisions, `ts`, ...). An all-digit value, number or
 *   string, counts only under a column the table map declares (or `entity_id`): with integer ids a
 *   priority or a count equals some project's id by chance.
 * - It is attributable to another project when its entity's row belongs to one (so an edit whose
 *   `change` names no project is judged by its entity), when a project column names one, or when a
 *   pivot key names a row of one. What has no synced row is resolved through the server's rows in the
 *   conflicts, then the unsynced creates in `intents`, then the quarantined creates, then the
 *   quarantined edits: the first that names a project decides, so a move that was never sent does not
 *   change whose entity it is.
 *
 * That order holds for a UUID. Any other id may be unique in its table alone, and a write does not
 * say which table it is for, so a row and a create with one id can be two entities: the id belongs
 * to the projects of both, and only the conflicts and the edits come after. A pivot key does say its
 * table, so a row of the pivot decides for it, then the writes that name a project under the pivot's
 * project column.
 *
 * Everything else, malformed rows included, cannot be attributed and goes.
 *
 * Returns the entities this resolves to the evicted project without a synced row that says so: those
 * of its quarantined creates and its conflicts, and of the logged creates that depend on them (a
 * comment on a quarantined task). The caller evicts their logged writes, which nothing ties to the project once the
 * quarantined row is gone. It also returns which ids are pivots of the project. Must run before the
 * eviction deletes any row or intent, which is what attribution reads. A no-op when nothing is
 * quarantined or in conflict.
 */
export async function evictHeldWrites(
  tx: PgliteTransaction,
  projectId: ProjectId,
  entities: ReadonlyArray<EntityId>,
  scopedTables: EvictProjectScopedTables
): Promise<HeldWritesEvicted> {
  const rows = await readQuarantinedIntents(tx);
  const conflicts = (
    await tx.query<{ entity: string; id: string; value: unknown }>(
      `SELECT id::text AS id, entity_id::text AS entity, conflict_snapshot->'value' AS value
         FROM intents WHERE conflict_snapshot IS NOT NULL`
    )
  ).rows.map(({ entity, id, value }): ConflictedWrite => ({
    entity: idOf(entity),
    id,
    records: [value].filter(isRecord),
  }));
  if (rows.length === 0 && conflicts.length === 0) {
    return { entities: [], intents: [], pivots: new Map() };
  }
  const quarantined = rows.map(({ id, intent }) => quarantinedWrite(id, intent));
  const creates = (
    await tx.query<{ change: unknown; id: string }>(
      'SELECT entity_id::text AS id, change FROM intents WHERE expected_revision = 0'
    )
  ).rows.map(({ change, id }): LoggedWrite => ({
    entity: idOf(id),
    records: [change].filter(isRecord),
  }));
  const logged = (
    await tx.query<{ id: string }>('SELECT DISTINCT entity_id::text AS id FROM intents')
  ).rows.map((row) => row.id);

  const columns = attributionColumns(scopedTables);
  const ids = new Set<string>();
  const addId = (value: unknown): void => {
    const id = idOf(value);
    if (id !== undefined) ids.add(id);
  };
  logged.forEach(addId);
  for (const { records } of [...quarantined, ...conflicts]) {
    for (const record of records) Object.values(record).forEach(addId);
  }
  for (const { records } of creates) {
    for (const record of records) {
      for (const column of columns.declared) addId(record[column]);
    }
  }

  const project = idOf(projectId) ?? projectId;
  const { dangling, pivotRows, synced } = await syncedOwners(tx, ids, scopedTables);
  const danglingOwners: Owners = new Map();
  const conflictRows: Owners = new Map();
  const loggedCreates: Owners = new Map();
  const quarantinedCreates: Owners = new Map();
  const quarantinedEdits: Owners = new Map();
  /** Each project a write names, as its own owner: the id may be written to as an entity too. */
  const namedProjects: Owners = new Map();
  /** `byColumn` holds what the writes say under each project column. */
  const evidence = [
    { byColumn: new Map(), owners: conflictRows, writes: conflicts },
    { byColumn: new Map(), owners: loggedCreates, writes: creates },
    {
      byColumn: new Map(),
      owners: quarantinedCreates,
      writes: quarantined.filter((write) => write.create),
    },
    {
      byColumn: new Map(),
      owners: quarantinedEdits,
      writes: quarantined.filter((write) => !write.create),
    },
  ] satisfies ReadonlyArray<{
    byColumn: OwnersBy;
    owners: Owners;
    writes: ReadonlyArray<LoggedWrite>;
  }>;
  const rowsAndCreates = [synced, danglingOwners, loggedCreates, quarantinedCreates];
  const strongestFirst = [
    synced,
    danglingOwners,
    conflictRows,
    loggedCreates,
    quarantinedCreates,
    quarantinedEdits,
    namedProjects,
  ];
  /** The projects of `id`: of the first of `tiers` that has it, or for a non-UUID of all of `joint`. */
  const lookUp = (
    id: string,
    joint: ReadonlyArray<Owners>,
    tiers: ReadonlyArray<Owners>
  ): ReadonlySet<string> => {
    if (!UUID_KEY.test(id)) {
      const projects = joint.flatMap((owners) => [...(owners.get(id) ?? [])]);
      if (projects.length > 0) return new Set(projects);
    }
    return tiers.find((owners) => owners.has(id))?.get(id) ?? NO_PROJECTS;
  };
  const resolve = (value: unknown): ReadonlySet<string> => {
    const id = idOf(value);
    return id === undefined ? NO_PROJECTS : lookUp(id, rowsAndCreates, strongestFirst);
  };
  /** The projects the writes give `id` as a row whose project column is `column`. */
  const writtenUnder = (column: string, id: string): ReadonlySet<string> => {
    const tiers = evidence.map(({ byColumn }) => ownersOf(byColumn, column));
    return lookUp(id, tiers.slice(1, 3), tiers); // the creates, logged and quarantined
  };
  /** The projects of the row of one of `pivots` that `id` names; empty when none is known. */
  const resolvePivot = (pivots: ReadonlyArray<ProjectPivot>, id: string): ReadonlySet<string> =>
    new Set(
      pivots.flatMap((pivot) => [
        ...(pivotRows.get(pivot.table)?.get(id) ?? writtenUnder(pivot.projectColumn, id)),
      ])
    );
  const pivotsOf = pivotsByColumn(scopedTables);
  /** {@link resolve}, for a value under `column`: a pivot key names a row of its pivot, if known. */
  const resolveIn = (column: string, value: unknown): ReadonlySet<string> => {
    const id = idOf(value);
    const pivots = pivotsOf.get(column);
    if (id === undefined || pivots === undefined) return resolve(value);
    const projects = resolvePivot(pivots, id);
    return projects.size > 0 ? projects : resolve(id);
  };
  // Project ids are strings, so any string names a project, one with no row here included. A number
  // does when it is the id of a project known here (an integer project column); else it is malformed.
  const projectNamed = (value: unknown): string | undefined => {
    const id = idOf(value);
    if (id === undefined || typeof value === 'string') return id;
    return id === project || synced.get(id)?.has(id) === true ? id : undefined;
  };

  // Project columns first: a pivot row carries one, so the pivot keys then resolve in one pass.
  for (const { byColumn, owners, writes } of evidence) {
    for (const { entity, records } of writes) {
      for (const record of records) {
        for (const column of columns.direct) {
          // The log's own creates passed the row contract, and a conflict holds the server's row, so
          // a number there is a project's id.
          const trusted = writes === creates || writes === conflicts;
          const named = trusted ? idOf(record[column]) : projectNamed(record[column]);
          if (named === undefined) continue;
          addOwner(namedProjects, named, named);
          if (entity === undefined) continue;
          addOwner(owners, entity, named);
          addOwner(ownersOf(byColumn, column), entity, named);
        }
      }
    }
  }
  for (const { id, key, pivot } of dangling) {
    const projects = resolvePivot([pivot], key);
    for (const owner of projects.size > 0 ? projects : resolve(key)) {
      addOwner(danglingOwners, id, owner);
    }
  }
  // Resolved in full before any is added, so the result does not depend on the order of the log.
  const dependents = evidence.flatMap(({ owners, writes }) =>
    writes.flatMap(({ entity, records }) =>
      entity === undefined
        ? []
        : records.flatMap((record) =>
            [...columns.pivotKeys].flatMap((column) =>
              [...resolveIn(column, record[column])].map((owner) => ({ entity, owner, owners }))
            )
          )
    )
  );
  for (const { entity, owner, owners } of dependents) addOwner(owners, entity, owner);

  const evicted = new Set([project, ...entities.map((id) => idOf(id))]);
  const namesEvicted = ([column, value]: [string, unknown]): boolean => {
    const id = idUnder(columns, column, value);
    return id !== undefined && (evicted.has(id) || resolveIn(column, id).has(project));
  };
  const isAttributed = ({ entity, records }: LoggedWrite): boolean =>
    resolve(entity).size > 0 ||
    records.some(
      (record) =>
        [...columns.direct].some((column) => projectNamed(record[column]) !== undefined) ||
        [...columns.pivotKeys].some((column) => resolveIn(column, record[column]).size > 0) ||
        columns.edges.some((edge) =>
          edge.every((column) => resolveIn(column, record[column]).size > 0)
        )
    );
  const goes = (write: LoggedWrite): boolean =>
    !isAttributed(write) ||
    write.records.some((record) => Object.entries(record).some(namesEvicted));
  await deleteQuarantinedIntents(
    tx,
    quarantined.filter(goes).map(({ id }) => id)
  );

  // As the log spells them, since the caller matches them against it. An entity whose synced row
  // resolves is the caller's to evict: it read those rows itself. A create with that id is another
  // entity's, though, when the id is not a UUID, and only the creates tie that one to the project.
  const isUnsyncedHere = (id: string): boolean => {
    const key = idKey(id);
    if (!synced.has(key)) return resolve(id).has(project);
    return (
      !UUID_KEY.test(key) &&
      [loggedCreates, quarantinedCreates].some((owners) => owners.get(key)?.has(project))
    );
  };
  const spellings = [
    ...logged,
    ...rows.map(({ intent }) => intent['entity_id']).filter((id) => typeof id === 'string'),
  ];
  const pivots = new Map(
    [...pivotsOf.values()].flat().map(({ projectColumn }) => {
      const written = evidence.flatMap(({ byColumn }) => [
        ...ownersOf(byColumn, projectColumn).keys(),
      ]);
      const here = written.filter((id) => writtenUnder(projectColumn, id).has(project));
      return [projectColumn, here] as const;
    })
  );
  return {
    entities: [...new Set(spellings)].filter(isUnsyncedHere).map((id) => asEntityId(id)),
    intents: conflicts.filter(goes).map(({ id }) => asIntentId(id)),
    pivots,
  };
}
