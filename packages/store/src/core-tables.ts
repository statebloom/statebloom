// What `createStoreCore` derives from its one map of tables: the columns the sync sink writes, the
// tables whose batches the coordinator adopts, and what a revocation deletes. Each names a table's id
// and revision columns, so they are read from one place, and a contradiction is an error of the boot.
import type { TableFacts } from './catalog.js';
import type { PgliteTransaction } from './engine.js';
import { ClientSchemaError } from './client-schema-error.js';
import type {
  RevokeProjectScopedTables,
  RevokeScopedTables,
  ProjectPivot,
  ProjectScopedResolution,
} from './revoke-delete.js';
import type { EntityOverlayDefinition } from './projection/entity-overlay.js';
import type { RegisteredProjection } from './projection/registry.js';
import type { StoreRequest } from './protocol.js';
import { definedTables, entityIdColumn, type ClientSchema } from './schema-loader.js';
import { LIBRARY_TABLES, quoteIdent } from './store-tables.js';
import type { BaseTableSinkEntry } from './sync/base-table-sink.js';

/**
 * How the rows of a table belong to a project, for `revokeProject`:
 *
 * - `'self'`: the table holds the projects, and its id is the project's.
 * - `{ column }`: the column holds the project's id.
 * - `{ column, through }`: the column holds the id of a row of the table `through`, which has a
 *   `{ column }` rule of its own. A comment belongs to the project of its task, for example.
 * - `{ columns, through }`: the two columns hold ids of rows of `through`, as in a table of links. A row
 *   belongs to the project when either of them does.
 */
export type ProjectRule =
  | 'self'
  | { readonly column: string; readonly through?: string }
  | { readonly columns: readonly [string, string]; readonly through: string };

/** What a store core has to know of one table of the schema; see `StoreCoreOptions.tables`. */
export interface StoreTable {
  /**
   * The columns the sync feed delivers. The id, the revision and every column the rest of the entry
   * names are added, so they need not be listed. A listed column a row lacks is written as NULL. A column of
   * the table that is neither listed nor added needs a default, since no row would have a value for it. Only
   * `deleted_at` may stay empty.
   */
  readonly columns: ReadonlyArray<string>;
  /**
   * The table's key column. Default: the one the schema's `entities` names, or else the overlay's, or
   * else `'id'`.
   */
  readonly idColumn?: string;
  /** The definition the table's projections pass to `optimisticEntity`. */
  readonly overlay?: EntityOverlayDefinition<string>;
  /**
   * How a row belongs to a project, or null when it belongs to none: a project the user lost access to
   * then leaves the table's rows in place.
   */
  readonly project: ProjectRule | null;
  /** The table's version column. Default: the overlay's, or else `'revision'`. */
  readonly revisionColumn?: string;
  /**
   * The column with the workspace id, which must be NOT NULL: a revocation would leave a row that names no
   * workspace. Or null for a table that is not scoped to the workspace: a
   * workspace the user lost access to then leaves the table's rows in place. Null is refused when the
   * overlay has the scope column `workspace_id`.
   */
  readonly workspace: string | null;
}

/** Every table of the schema by its name, with what a store core has to know of it. */
export type StoreTables = Readonly<Record<string, StoreTable>>;

/** The lists the parts of a store core take, from one {@link StoreTables}. */
export interface CoreTables {
  /** The tables that take writes, for `createSyncBackSinks`. */
  readonly entities: ReadonlyArray<{
    readonly baseTable: string;
    readonly idColumn: string;
    readonly revisionColumn: string;
  }>;
  readonly projectTables: RevokeProjectScopedTables;
  readonly scopedTables: RevokeScopedTables;
  readonly sink: ReadonlyArray<BaseTableSinkEntry>;
}

/** The one name `candidates` agree on; those left out say nothing. */
function agreed(
  table: string,
  what: string,
  candidates: ReadonlyArray<string | undefined>,
  fallback: string
): string {
  const named = [...new Set(candidates.filter((it) => it !== undefined))];
  if (named.length > 1) {
    throw new ClientSchemaError(
      `[store] the table ${table} has more than one ${what}: ${named.join(', ')}. Name the same one ` +
        "in the schema's entities, the table's entry and its overlay"
    );
  }
  return named[0] ?? fallback;
}

function overlayColumns(overlay: EntityOverlayDefinition<string>): ReadonlyArray<string> {
  return [
    ...overlay.scopeColumns.map((column) => column.name),
    overlay.deletedColumn?.name ?? 'deleted_at',
    ...(overlay.textColumns ?? []),
    ...(overlay.instantColumns ?? []),
    ...Object.keys(overlay.passthroughTypes),
  ];
}

function projectColumns(rule: ProjectRule | null): ReadonlyArray<string> {
  if (rule === null || rule === 'self') return [];
  return 'columns' in rule ? rule.columns : [rule.column];
}

/**
 * Checks `tables` against `schema` and derives what the parts of a core take. Throws
 * `ClientSchemaError` for a table the schema defines and the map leaves out, one it does not define, and
 * an entry that contradicts the schema or itself.
 */
export function compileTables(schema: ClientSchema, tables: StoreTables): CoreTables {
  const defined = definedTables(schema);
  const missing = defined.filter((table) => !Object.hasOwn(tables, table));
  if (missing.length > 0) {
    throw new ClientSchemaError(
      `[store] the store core's tables do not list ${missing.join(', ')}: the schema defines them`
    );
  }
  const unknown = Object.keys(tables).filter((table) => !defined.includes(table));
  if (unknown.length > 0) {
    throw new ClientSchemaError(
      `[store] the store core's tables list ${unknown.join(', ')}, which the schema does not define`
    );
  }

  const idColumn = (table: string): string => {
    const entry = tables[table];
    return agreed(
      table,
      'id column',
      [
        entityIdColumn(schema.entities, table),
        entry?.idColumn,
        entry?.overlay && (entry.overlay.idColumn ?? 'id'),
      ],
      'id'
    );
  };
  // One object per table: a revocation resolves the rows of each pivot once.
  const pivots = new Map<string, ProjectPivot>();
  const pivotOf = (table: string, through: string): ProjectPivot => {
    const known = pivots.get(through);
    if (known !== undefined) return known;
    const rule = Object.hasOwn(tables, through) ? tables[through]?.project : undefined;
    if (rule == null || rule === 'self' || !('column' in rule) || rule.through !== undefined) {
      throw new ClientSchemaError(
        `[store] the table ${table} belongs to a project through ${through}, whose own rule must be ` +
          'a column with the project id'
      );
    }
    const pivot = { idColumn: idColumn(through), projectColumn: rule.column, table: through };
    pivots.set(through, pivot);
    return pivot;
  };
  const resolution = (table: string, rule: ProjectRule): ProjectScopedResolution => {
    if (rule === 'self') return { idColumn: idColumn(table), kind: 'self' };
    // Only a table that takes writes has rows the intent log may name.
    const entityId = Object.hasOwn(schema.entities, table) ? idColumn(table) : null;
    if ('columns' in rule) {
      const pivot = pivotOf(table, rule.through);
      return { columns: rule.columns, idColumn: entityId, kind: 'pivot-endpoints', pivot };
    }
    if (rule.through === undefined) {
      return { column: rule.column, idColumn: entityId, kind: 'direct' };
    }
    const pivot = pivotOf(table, rule.through);
    return { column: rule.column, idColumn: entityId, kind: 'via-pivot', pivot };
  };

  const entities: Array<CoreTables['entities'][number]> = [];
  const projectTables: Record<string, ProjectScopedResolution> = {};
  const scopedTables: Record<string, string | null> = {};
  const sink: BaseTableSinkEntry[] = [];
  for (const [table, entry] of Object.entries(tables)) {
    const { overlay, project, workspace } = entry;
    if (overlay !== undefined && overlay.baseTable !== table) {
      throw new ClientSchemaError(
        `[store] the overlay of the table ${table} names another one, ${overlay.baseTable}`
      );
    }
    if (workspace === null && overlay?.scopeColumns.some((it) => it.name === 'workspace_id')) {
      throw new ClientSchemaError(
        `[store] the table ${table} has workspace: null, but its overlay has the scope column ` +
          "workspace_id: name that column as the table's workspace, or a revocation leaves its rows"
      );
    }
    const id = idColumn(table);
    const revision = agreed(
      table,
      'revision column',
      [entry.revisionColumn, overlay && (overlay.revisionColumn ?? 'revision')],
      'revision'
    );
    const columns = new Set([
      ...entry.columns,
      ...(workspace === null ? [] : [workspace]),
      ...projectColumns(project),
      ...(overlay === undefined ? [] : overlayColumns(overlay)),
    ]);
    columns.delete(id);
    columns.delete(revision);
    sink.push({ columns: [...columns], idColumn: id, revisionColumn: revision, table });
    if (Object.hasOwn(schema.entities, table)) {
      entities.push({ idColumn: id, baseTable: table, revisionColumn: revision });
    }
    scopedTables[table] = workspace;
    if (project !== null) projectTables[table] = resolution(table, project);
  }
  return { entities, projectTables, scopedTables, sink };
}

/** SQLSTATE of `=` between two types that have none. */
const UNDEFINED_FUNCTION = '42883';

/** Throws when Postgres cannot compare a column with the id it refers to, which every revocation of a project does. */
async function checkPivotKeys(
  db: Pick<PgliteTransaction, 'query'>,
  projectTables: RevokeProjectScopedTables
): Promise<void> {
  for (const [table, resolution] of Object.entries(projectTables)) {
    if (!('pivot' in resolution)) continue;
    const { pivot } = resolution;
    const columns = resolution.kind === 'via-pivot' ? [resolution.column] : resolution.columns;
    for (const column of columns) {
      try {
        await db.query(
          `SELECT true FROM ${quoteIdent(table)} WHERE ${quoteIdent(column)} IN ` +
            `(SELECT ${quoteIdent(pivot.idColumn)} FROM ${quoteIdent(pivot.table)}) LIMIT 0`
        );
      } catch (error) {
        if ((error as { code?: unknown }).code !== UNDEFINED_FUNCTION) throw error;
        throw new ClientSchemaError(
          `[store] Postgres cannot compare the column ${column} of ${table} with ${pivot.idColumn} of ` +
            `${pivot.table}, which it refers to, so no project could be revoked: give both the same type`
        );
      }
    }
  }
}

/**
 * Throws `ClientSchemaError` for a table of the database `db` that `tables` does not list, since a revocation
 * would leave its rows, for one that a sync cannot write as `tables` says, and for one whose rows a revocation
 * could not find. `found` is the database's tables.
 */
export async function checkDatabase(
  db: Pick<PgliteTransaction, 'query'>,
  found: ReadonlyMap<string, TableFacts>,
  { projectTables, scopedTables, sink }: CoreTables
): Promise<void> {
  const listed = new Set([...LIBRARY_TABLES, ...sink.map((it) => it.table)]);
  const unlisted = [...found.keys()].filter((table) => !listed.has(table));
  if (unlisted.length > 0) {
    throw new ClientSchemaError(
      `[store] the store core's tables do not list ${unlisted.join(', ')}: the database has them, and ` +
        'a revocation would leave their rows'
    );
  }
  for (const { columns, idColumn = 'id', revisionColumn = 'revision', table } of sink) {
    const facts = found.get(table);
    const written = [idColumn, revisionColumn, ...columns];
    const missing = written.filter((column) => !facts?.columns.includes(column));
    if (facts === undefined || missing.length > 0) {
      throw new ClientSchemaError(
        `[store] the table ${table} does not have ${missing.join(', ')}, which its entry, its overlay or ` +
          'the schema names. Without a name for them, the revision column is revision and the ' +
          "overlay's deletedColumn is deleted_at"
      );
    }
    if (!facts.keys.includes(idColumn)) {
      throw new ClientSchemaError(
        `[store] the id column ${idColumn} of ${table} is not unique: make it the PRIMARY KEY, or add ` +
          'UNIQUE, so that a sync can replace a row'
      );
    }
    if (facts.hasForeignKey) {
      throw new ClientSchemaError(
        `[store] the table ${table} has a foreign key, which a sync or a revocation can violate: ` +
          'remove it'
      );
    }
    const workspace = scopedTables[table];
    if (typeof workspace === 'string' && !facts.notNull.includes(workspace)) {
      throw new ClientSchemaError(
        `[store] the workspace column ${workspace} of ${table} can be NULL, and a revocation would leave ` +
          'such a row: make the column NOT NULL'
      );
    }
    // An empty `deleted_at` is right for a feed that sends a `delete` in its place.
    const dropped = facts.plain.filter((it) => it !== 'deleted_at' && !written.includes(it));
    if (dropped.length > 0) {
      throw new ClientSchemaError(
        `[store] the entry of ${table} does not list ${dropped.join(', ')}, so a sync would drop the ` +
          "server's value: list the column, give it a default, or remove it from the table"
      );
    }
  }
  await checkPivotKeys(db, projectTables);
}

/**
 * Throws `ClientSchemaError` when a projection declares a table the store does not have, since it would
 * never be re-run for the table it meant, or has an `optimistic` table whose writes it is not re-run for,
 * since the page would go on applying them. So it does when `declared`, what the page is optimistic about,
 * is not what the projections say.
 */
export function checkProjectionTables(
  schema: ClientSchema,
  projections: ReadonlyArray<RegisteredProjection<never, unknown>>,
  declared: Extract<StoreRequest, { kind: 'boot' }>['optimistic'] = []
): void {
  const known = new Set([...definedTables(schema), ...LIBRARY_TABLES]);
  for (const projection of projections) {
    const { name, tables } = projection;
    const optimistic = projection.kind === 'coordinator' ? undefined : projection.optimistic;
    if (optimistic !== undefined) {
      const { table } = optimistic;
      if (!Object.hasOwn(schema.entities, table) || tables?.includes(table) === false) {
        throw new ClientSchemaError(
          `[store] the projection ${name} is optimistic about writes to ${table}: name that table in ` +
            "the schema's entities and in the projection's tables"
        );
      }
    }
    const unknown = (tables ?? []).filter((table) => !known.has(table));
    if (unknown.length > 0) {
      throw new ClientSchemaError(
        `[store] the projection ${name} reads ${unknown.join(', ')}, which the schema does not define`
      );
    }
  }
  for (const { name, table } of declared) {
    const projection = projections.find((it) => it.name === name);
    const own = projection?.kind === 'coordinator' ? undefined : projection?.optimistic?.table;
    if (own === table) continue;
    const found =
      projection === undefined
        ? 'has no projection of that name'
        : own === undefined
          ? 'has that projection without `optimistic`'
          : `has it for the table ${own}`;
    throw new ClientSchemaError(
      `[store] the page is optimistic about the projection ${name} and the table ${table}, but the ` +
        `store core ${found}: give both the same object`
    );
  }
}
