// What the library adds to run on SQLite: its writes to `intents`, the statements of the sync sink, and an
// eviction. The DDL, the library's own `intents` among it, is loaded as it is: SQLite takes any type name.
import {
  createBaseTableSink,
  loadSchema,
  type ClientSchema,
  type IntentChange,
  type IntentPersistence,
} from '@statebloom/store';
import {
  canonicalId,
  deleteProject,
  deleteWorkspace,
  entityIdColumn,
  unknownTable,
  type PgliteTransaction,
  type SinkDialect,
  type StoreBackend,
} from '@statebloom/store/internal';
import { columnTypes, decodeColumn, type ColumnTypes } from '../codec';

const ident = (name: string): string => `"${name.replaceAll('"', '""')}"`;
const STAGED = 'statebloom_staged_rows';

/** The statements of base-table-sink.ts: no DISTINCT ON, no bigserial, and a numbered row for the order. */
function sinkDialect(types: ColumnTypes): SinkDialect {
  return {
    encode(table, column, value) {
      const decoded = decodeColumn(types, table, column, value);
      return typeof decoded === 'boolean' ? Number(decoded) : decoded;
    },
    maxParameters: 32_766,
    statements(entry) {
      const idColumn = entry.idColumn ?? 'id';
      const revisionColumn = entry.revisionColumn ?? 'revision';
      const columns = [idColumn, revisionColumn, ...entry.columns];
      const [table, id, revision] = [entry.table, idColumn, revisionColumn].map(ident);
      const names = columns.map(ident).join(', ');
      const row = (at: number): string =>
        `(${columns.map((_, index) => `$${at * columns.length + index + 1}`).join(', ')})`;
      const sets = columns.slice(1).map((it) => `${ident(it)} = excluded.${ident(it)}`);
      return {
        clear: `DELETE FROM ${table}`,
        columns,
        createStaged: `DROP TABLE IF EXISTS ${STAGED};
          CREATE TABLE ${STAGED} AS SELECT ${names} FROM ${table} WHERE FALSE;`,
        idColumn,
        remove: `DELETE FROM ${table} WHERE ${id} = $1`,
        replace: `DELETE FROM ${table};
          INSERT INTO ${table} (${names})
            SELECT ${names} FROM (
              SELECT *, row_number() OVER (PARTITION BY ${id} ORDER BY ${revision} DESC, rowid DESC) AS age
              FROM ${STAGED} AS staged
              WHERE ${revision} IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM ${STAGED} AS deleted
                WHERE deleted.${revision} IS NULL AND deleted.${id} = staged.${id}
                  AND deleted.rowid > staged.rowid)
            ) WHERE age = 1;
          DROP TABLE ${STAGED};`,
        revisionColumn,
        stage: (rows) =>
          `INSERT INTO ${STAGED} (${names}) VALUES ${Array.from({ length: rows }, (_, at) => row(at)).join(', ')}`,
        upsert: `INSERT INTO ${table} (${names}) VALUES ${row(0)}
          ON CONFLICT (${id}) DO UPDATE SET ${sets.join(', ')} WHERE ${table}.${revision} <= excluded.${revision}`,
      };
    },
  };
}

type Statement = readonly [sql: string, params: ReadonlyArray<unknown>];

/** intent/store.ts writes a list as one statement of data-modifying CTEs, which SQLite has not. */
function statementOf<V extends object>(
  change: IntentChange<V>,
  workspaceId: string,
  entities: ClientSchema['entities'],
  types: ColumnTypes
): Statement {
  const inIds = 'id IN (SELECT value FROM json_each($1))';
  switch (change.op) {
    case 'insert': {
      const { intent } = change;
      const idColumn = entityIdColumn(entities, intent.entityTable);
      if (idColumn === undefined) throw unknownTable(intent.entityTable);
      return [
        `INSERT INTO intents (id, entity_id, workspace_id, op, change, expected_revision, audit_label,
           status, server_revision, ts, entity_table) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          intent.id,
          String(decodeColumn(types, intent.entityTable, idColumn, intent.entityId)),
          canonicalId(workspaceId),
          intent.op,
          JSON.stringify(intent.change),
          intent.expectedRevision,
          intent.auditLabel,
          intent.status,
          intent.serverRevision ?? null,
          intent.ts,
          intent.entityTable,
        ],
      ];
    }
    case 'update': {
      const { conflict, expectedRevision, op, serverRevision, status } = change.set;
      const sets = Object.entries({
        conflict_snapshot: conflict && JSON.stringify(conflict),
        expected_revision: expectedRevision,
        op,
        server_revision: serverRevision,
        status,
      }).filter(([, value]) => value !== undefined);
      return [
        `UPDATE intents SET ${sets.map(([name], at) => `${name} = $${at + 2}`).join(', ')} WHERE ${inIds}`,
        [JSON.stringify(change.ids), ...sets.map(([, value]) => value)],
      ];
    }
    case 'remove':
      return [`DELETE FROM intents WHERE ${inIds}`, [JSON.stringify(change.ids)]];
  }
}

/** Columns of evict.ts and evict-conflicts.ts that Postgres gives as a boolean or as parsed JSON. */
const BOOLEANS = new Set(['hasPivot', 'isCreate', 'isOfProject']);
const JSON_COLUMNS = new Set(['change', 'value']);

/**
 * evict.ts and evict-conflicts.ts build their SQL from about ten Postgres forms. This rewrites those forms
 * and leaves what the statements decide alone. A port would write them for SQLite.
 */
function rewriting(tx: PgliteTransaction): PgliteTransaction {
  const rewrite = (sql: string): string =>
    sql
      .replaceAll(
        /\(SELECT DISTINCT ON \(entity_table, entity_id\) entity_table, entity_id, change\s+FROM intents WHERE op = 'create' ORDER BY entity_table, entity_id, ts DESC\)/g,
        `(SELECT entity_table, entity_id, change FROM (SELECT *, row_number() OVER (
           PARTITION BY entity_table, entity_id ORDER BY ts DESC) AS age
         FROM intents WHERE op = 'create') WHERE age = 1)`
      )
      .replaceAll(/translate\(lower\((.+?)\), '\{\}-', ''\)/g, "replace(replace(replace(lower($1), '{', ''), '}', ''), '-', '')")
      .replaceAll(
        /CASE WHEN (.+?) ~ '\^\[0-9a-f\]\{32\}\$' THEN/g,
        "CASE WHEN length($1) = 32 AND $1 NOT GLOB '*[^0-9a-f]*' THEN"
      )
      .replaceAll(/= ANY\((\$\d+)::text\[\]\)/g, 'IN (SELECT value FROM json_each($1))')
      .replaceAll('NULL::text', 'NULL')
      .replaceAll(/((?:\w+\.)?(?:"[^"]+"|\w+))::text/g, 'CAST($1 AS TEXT)');
  return {
    exec: (sql) => tx.exec(sql),
    async query<Row>(sql: string, params: ReadonlyArray<unknown> = []) {
      const { rows } = await tx.query<Record<string, unknown>>(
        rewrite(sql),
        params.map((it) => (Array.isArray(it) ? JSON.stringify(it) : it))
      );
      const read = ([name, value]: [string, unknown]): [string, unknown] => {
        if (value !== null && BOOLEANS.has(name)) return [name, value === 1];
        return [name, value !== null && JSON_COLUMNS.has(name) ? JSON.parse(String(value)) : value];
      };
      return {
        rows: rows.map((row) => Object.fromEntries(Object.entries(row).map(read)) as Row),
      };
    },
  };
}

export function sqliteBackend(
  schema: ClientSchema,
  { chunkRows }: { chunkRows?: number } = {}
): StoreBackend {
  const types = columnTypes(schema);
  return {
    deleteProject: (tx, ...rest) => deleteProject(rewriting(tx), ...rest),
    deleteWorkspace: (tx, ...rest) => deleteWorkspace(rewriting(tx), ...rest),
    loadSchema,
    persistence<V extends object>(
      ...[engine, workspaceId, entities]: Parameters<StoreBackend['persistence']>
    ): IntentPersistence<V> {
      return {
        async write(changes, tx) {
          const statements = changes.map((it) => statementOf(it, workspaceId, entities, types));
          const run = async (on: Pick<PgliteTransaction, 'query'>) => {
            for (const [sql, params] of statements) await on.query(sql, params);
          };
          await (tx === undefined ? engine.transaction(run) : run(tx));
        },
      };
    },
    sink: (engine, entries) =>
      createBaseTableSink(engine, entries, {
        dialect: sinkDialect(types),
        ...(chunkRows !== undefined && { chunkRows }),
      }),
  };
}
