// evict.ts without SQL: the same rules over the maps of the engine. What it decides about conflicts is the
// library's own `decideConflicts`, which reads through an interface on this branch.
import { asEntityId, asIntentId, type ProjectId, type WorkspaceId } from '@statebloom/core';
import { projectEvictionOrder } from '@statebloom/store/internal';
import {
  decideConflicts,
  idKey,
  projectNamer,
  type ConflictReads,
  type EvictedEntity,
  type EvictedWrites,
  type EvictProjectScopedTables,
  type EvictScopedTables,
  type OwnerRow,
  type ProjectPivot,
  type ProjectScopedResolution,
} from '@statebloom/store/internal';
import type { Row, StoredIntent, TanStackEngine } from './engine';

const keyOf = (value: unknown): string | undefined =>
  value === null || value === undefined || value === '' ? undefined : idKey(String(value));
const loose = (value: unknown): string => String(value).toLowerCase().replaceAll(/[{}-]/g, '');
const text = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

/** The creates in the log, of each entity the newest one alone. */
function newestCreates(engine: TanStackEngine): ReadonlyArray<StoredIntent> {
  const newest = new Map<string, StoredIntent>();
  for (const it of engine.intents.values()) {
    const key = `${it.entityTable} ${it.entityId}`;
    if (it.op === 'create' && (newest.get(key)?.ts ?? -Infinity) < it.ts) newest.set(key, it);
  }
  return [...newest.values()];
}

function conflictReads(
  engine: TanStackEngine,
  scopedTables: EvictProjectScopedTables
): ConflictReads {
  const rows = (table: string) => [...engine.table(table).base.values()];
  const entity = (it: StoredIntent) => ({ id: it.entityId as string, table: it.entityTable });
  return {
    conflicts: async () =>
      [...engine.intents.values()].flatMap((it) =>
        it.conflict === undefined
          ? []
          : [{ entity: it.entityId, id: it.id, table: it.entityTable, value: it.conflict.value }]
      ),
    creates: async () =>
      newestCreates(engine).map((it) => ({ ...entity(it), change: it.change as Row })),
    logged: async () => [...engine.intents.values()].map(entity),
    async owners(ids) {
      const wanted = new Set(ids);
      const found: Array<{ pivot?: ProjectPivot; rows: OwnerRow[]; table: string }> = [];
      const owned = (table: string, id: string, project: string): void => {
        found.push({
          rows: rows(table)
            .filter((row) => wanted.has(loose(row[id])))
            .map((row) => ({
              hasPivot: true,
              id: String(row[id]),
              pivot: null,
              project: text(row[project]),
            })),
          table,
        });
      };
      for (const [table, resolution] of Object.entries(scopedTables)) {
        if ('pivot' in resolution) {
          const { pivot } = resolution;
          owned(pivot.table, pivot.idColumn, pivot.projectColumn);
        }
        if (resolution.kind === 'self') owned(table, resolution.idColumn, resolution.idColumn);
        const { idColumn } = resolution;
        if (idColumn === null) continue;
        if (resolution.kind === 'direct') owned(table, idColumn, resolution.column);
        if (resolution.kind !== 'via-pivot') continue;
        const { column, pivot } = resolution;
        found.push({
          pivot,
          rows: rows(table)
            .filter((row) => wanted.has(loose(row[idColumn])))
            .map((row) => {
              const key = row[column];
              const owner = rows(pivot.table).find((it) => it[pivot.idColumn] === key);
              return {
                hasPivot: key === null || owner !== undefined,
                id: String(row[idColumn]),
                pivot: text(key),
                project: text(owner?.[pivot.projectColumn]),
              };
            }),
          table,
        });
      }
      return found;
    },
  };
}

export async function deleteProject(
  engine: TanStackEngine,
  projectId: ProjectId,
  scopedTables: EvictProjectScopedTables
): Promise<EvictedWrites> {
  const project = idKey(projectId);
  const held = await decideConflicts(conflictReads(engine, scopedTables), projectId, scopedTables);
  const creates = newestCreates(engine);
  const idsOf = (table: string, column: string): Set<string> =>
    new Set([...engine.table(table).base.values()].flatMap((row) => keyOf(row[column]) ?? []));

  // Each pivot by its table: its rows, those of the project, the creates in the log, and the project's that
  // are a create alone.
  const pivots = new Map<
    string,
    { all: Set<string>; logged: Set<string>; mine: Set<string>; pivot: ProjectPivot; unsynced: Set<string> }
  >();
  for (const resolution of Object.values(scopedTables)) {
    if (!('pivot' in resolution) || pivots.has(resolution.pivot.table)) continue;
    const { pivot } = resolution;
    const own = creates.filter((it) => it.entityTable === pivot.table);
    const named = own.filter((it) => keyOf((it.change as Row)[pivot.projectColumn]) === project);
    const all = idsOf(pivot.table, pivot.idColumn);
    const unsynced = [...(held.unsynced.get(pivot.table) ?? []), ...named.map((it) => idKey(it.entityId))];
    pivots.set(pivot.table, {
      all,
      logged: new Set(own.map((it) => idKey(it.entityId))),
      mine: new Set(
        engine
          .rowsWith(pivot.table, pivot.projectColumn, project)
          .flatMap((row) => keyOf(row[pivot.idColumn]) ?? [])
      ),
      pivot,
      unsynced: new Set(unsynced.filter((id) => !all.has(id))),
    });
  }
  const pivotOf = (table: string) => {
    const found = pivots.get(table);
    if (found === undefined) throw new Error(`no pivot ${table}`);
    return found;
  };

  const inProject = (resolution: ProjectScopedResolution, row: Row): boolean => {
    const via = (column: string, table: string): boolean => {
      const key = keyOf(row[column]);
      return key !== undefined && (pivotOf(table).mine.has(key) || pivotOf(table).unsynced.has(key));
    };
    switch (resolution.kind) {
      case 'self':
        return keyOf(row[resolution.idColumn]) === project;
      case 'direct':
        return keyOf(row[resolution.column]) === project;
      case 'via-pivot':
        return via(resolution.column, resolution.pivot.table);
      case 'pivot-endpoints':
        return resolution.columns.some((column) => via(column, resolution.pivot.table));
    }
  };
  const isUnattributed = (
    table: string,
    resolution: ProjectScopedResolution,
    row: Row,
    id: string
  ): boolean => {
    if (resolution.kind !== 'via-pivot') return false;
    const key = keyOf(row[resolution.column]);
    if (key === undefined) return false;
    const { all, logged } = pivotOf(resolution.pivot.table);
    const isElsewhere = (of: string, it: string) => held.elsewhere.get(of)?.includes(it) === true;
    return !all.has(key) && !logged.has(key) && !isElsewhere(resolution.pivot.table, key) && !isElsewhere(table, idKey(id));
  };

  const entities = new Map<string, EvictedEntity>();
  const byTable = new Map<string, Set<string>>();
  const add = (entity: EvictedEntity): void => {
    entities.set(JSON.stringify([entity.table, entity.id]), entity);
    const keys = byTable.get(entity.table) ?? new Set();
    byTable.set(entity.table, keys.add(idKey(entity.id)));
  };
  for (const [table, resolution] of Object.entries(scopedTables)) {
    if (resolution.kind === 'self') {
      add({ id: asEntityId(projectId), table });
      continue;
    }
    const { idColumn } = resolution;
    if (idColumn === null) continue;
    const goes = (row: Row, id: string): boolean =>
      inProject(resolution, row) || isUnattributed(table, resolution, row, id);
    for (const row of engine.table(table).base.values()) {
      const id = String(row[idColumn]);
      if (goes(row, id)) add({ id: asEntityId(id), table });
    }
    const synced = idsOf(table, idColumn);
    const own = creates.filter((it) => it.entityTable === table);
    const unsynced = own.filter((it) => goes(it.change as Row, it.entityId)).map((it) => it.entityId);
    if (resolution.kind === 'via-pivot') {
      const created = new Set(own.map((it) => idKey(it.entityId)));
      for (const it of engine.intents.values()) {
        const key = idKey(it.entityId);
        if (it.entityTable !== table || created.has(key)) continue;
        if (held.elsewhere.get(table)?.includes(key) !== true) unsynced.push(it.entityId);
      }
    }
    for (const id of unsynced) if (!synced.has(idKey(id))) add({ id, table });
  }
  for (const entity of held.entities) add(entity);

  const namesProject = projectNamer(
    projectId,
    [...entities.values()],
    new Map([...pivots.values()].map((it) => [it.pivot, [...it.unsynced, ...it.mine]])),
    scopedTables
  );
  const heldIntents = new Set(held.intents.map((id) => idKey(id)));
  const intents = [...engine.intents.values()].filter(
    (it) =>
      byTable.get(it.entityTable)?.has(idKey(it.entityId)) === true || heldIntents.has(idKey(it.id))
  );
  for (const { id } of intents) engine.setIntent(id, undefined);

  // `pivots` was read before the first delete, so the order does not decide what goes. It is kept.
  const incomplete: string[] = [];
  for (const table of projectEvictionOrder(scopedTables)) {
    const resolution = scopedTables[table];
    if (resolution === undefined) continue;
    let isIncomplete = false;
    for (const [id, row] of [...engine.table(table).base]) {
      const isOfProject = inProject(resolution, row);
      if (!isOfProject && !isUnattributed(table, resolution, row, id)) continue;
      engine.setRow(table, id, undefined);
      isIncomplete ||= !isOfProject;
    }
    if (isIncomplete) incomplete.push(table);
  }
  return {
    entities: [...entities.values()],
    incomplete,
    intents: intents.map(({ id }) => asIntentId(id)),
    namesProject,
  };
}

export function deleteWorkspace(
  engine: TanStackEngine,
  workspaceId: WorkspaceId,
  scopedTables: EvictScopedTables
): void {
  const workspace = idKey(workspaceId);
  for (const id of [...engine.intents.keys()]) engine.setIntent(id, undefined);
  for (const [table, column] of Object.entries(scopedTables)) {
    if (column === null) continue;
    for (const row of engine.rowsWith(table, column, workspace)) {
      engine.setRow(table, String(row['id']), undefined);
    }
  }
}
