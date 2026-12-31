// Loads a caller-injected client DDL into the engine. The DDL is a parameter: this loader carries no
// app-specific schema; the consumer supplies it.
import { readTables, type TableFacts } from './catalog.js';
import { ClientSchemaError } from './client-schema-error.js';
import type { PgliteEngine, PgliteTransaction } from './engine.js';
import { CREATE_INTENTS_TABLE } from './intent/table.js';
import { LIBRARY_TABLES } from './store-tables.js';

/** A table that takes writes, in {@link EntityTables}, when more is to be said than its id column. */
export interface EntityTable {
  /** The column that holds the id of the table's rows. */
  readonly id: string;
  /**
   * The column that holds the id of the row each row belongs to, and the table of that row, itself one
   * of `entities`: `{ column: 'task_id', table: 'tasks' }` for comments. A write whose `change` names a
   * parent is then not sent while the create of that parent waits for the server's answer. When the
   * server refuses that create, the write is refused with it and listed by `listRejects`. When two
   * creates name each other as parent, `emit` refuses the second: each would wait for the other. Without
   * `parent`, writes to different tables do not wait for each other.
   */
  readonly parent?: { readonly column: string; readonly table: string };
}

/**
 * Each table the application writes to through intents, with the column that holds the id of its
 * rows, or an {@link EntityTable} to name the column with their parent too. A write is stored with its
 * table, and with its entity id in the form that column's type gives it, so the application's own
 * column decides the id scheme: `uuid`, `integer`, or `text` for a ULID or a nanoid. An id the type
 * does not accept is refused, and the write is not stored.
 */
export type EntityTables<Table extends string = string> = Readonly<
  Record<Table, EntityTable | string>
>;

/** The id column `entities` give `table`; undefined for a table they do not name. */
export function entityIdColumn(entities: EntityTables, table: string): string | undefined {
  const entity = Object.hasOwn(entities, table) ? entities[table] : undefined;
  return typeof entity === 'object' ? entity.id : entity;
}

/**
 * A client schema: the DDL a consumer injects, and the tables that take writes.
 *
 * The library creates its own tables: `statebloom_intents` (the log of the writes made on this page) and, while a
 * large snapshot is applied, `statebloom_staged_rows`. A `sql` that declares one of them is
 * refused with `ClientSchemaError`, and so is a schema-qualified `CREATE TABLE` (write the bare
 * name), a table or index name that `sql` has twice, a table or column in `entities` that `sql` does not
 * define, and a parent table that `entities` does not name.
 *
 * Write the schema with `satisfies ClientSchema`, so that the names in `entities` stay in its type.
 * `Table` is then those names, and `emit` takes no other. The page needs only that type:
 * `createSyncedStore<keyof typeof schema.entities>`.
 *
 * DDL contract: `sql` is a sequence of `CREATE TABLE`, `CREATE INDEX` and
 * `CREATE UNIQUE INDEX` statements, each terminated by `;`, with `--` comments allowed, on a line of
 * their own or at the end of one.
 * Statement keywords are matched case-insensitively. A table name may be unquoted (folded to lower
 * case, as Postgres does) or double-quoted (case preserved); schema-qualified names are not
 * supported. Each table's statement plus its indexes form one block, and blocks are separated by a
 * blank line; a blank line inside a `CREATE TABLE` splits it. An index statement may span lines.
 */
export interface ClientSchema<Table extends string = string> {
  /** The tables that take writes, by the name Postgres stores; see {@link EntityTables}. */
  readonly entities: EntityTables<Table>;
  readonly sql: string;
}

/**
 * Split the generated DDL into one block per table (a `CREATE TABLE` plus its indexes),
 * dropping the leading comment header. The generator separates tables with a blank line.
 *
 * A single `exec()` of the whole schema crashes PGlite with `ERRORDATA_STACK_SIZE exceeded` once
 * the statement count grows large (a ~5-table schema survives it, a 22-table one does not).
 * Executing one statement at a time avoids the crash but adds ~70 worker round-trips, pushing cold
 * boot over its budget. Per-table blocks keep each `exec()` small enough to be safe with few
 * round-trips, so the cold-boot budget holds.
 */
export function splitSchemaBlocks(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
}

// Wrap the generated bare DDL so that loading it into an engine that has the tables already, one opened
// from a dump for example, is a no-op rather than an error.
export function guardDdl(sql: string): string {
  return sql
    .replaceAll(/\bCREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS\b)/gi, 'CREATE TABLE IF NOT EXISTS ')
    .replaceAll(/\bCREATE\s+INDEX\s+(?!IF\s+NOT\s+EXISTS\b)/gi, 'CREATE INDEX IF NOT EXISTS ')
    .replaceAll(
      /\bCREATE\s+UNIQUE\s+INDEX\s+(?!IF\s+NOT\s+EXISTS\b)/gi,
      'CREATE UNIQUE INDEX IF NOT EXISTS '
    );
}

/** A `CREATE TABLE` up to and including the table's name, quoted (group 1) or not (group 2). */
const CREATE_TABLE =
  /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_$]*))/i;

/** The same for a `CREATE INDEX` that names its index. */
const CREATE_INDEX =
  /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!ON\s)(?:IF\s+NOT\s+EXISTS\s+)?(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_$]*))/gi;

function storedName([, quoted, plain]: RegExpMatchArray): string | null {
  if (quoted !== undefined) return quoted.replaceAll('""', '"');
  return plain?.toLowerCase() ?? null;
}

/**
 * The table name a per-table DDL block declares, or null if the block has no `CREATE TABLE`. The
 * name is the one Postgres stores: an unquoted identifier folded to lower case, a double-quoted one
 * verbatim (`""` unescaped), so it matches the `relation "<name>" does not exist` message the lazy
 * wrapper keys on.
 */
export function parseTableName(block: string): string | null {
  const match = CREATE_TABLE.exec(block);
  return match === null ? null : storedName(match);
}

/**
 * Build a map from table name to its per-table DDL block (the `CREATE TABLE` plus all of its
 * indexes), keyed for on-first-use creation by the lazy engine wrapper. Each block is the same
 * crash-safe per-table unit `splitSchemaBlocks` produces (one small exec, never one giant
 * multi-table exec), so creating a table lazily preserves that invariant.
 */
export function buildTableBlocks(guardedSql: string): Map<string, string> {
  const blocks = new Map<string, string>();
  for (const block of splitSchemaBlocks(guardedSql)) {
    const name = parseTableName(block);
    if (name !== null) blocks.set(name, block);
  }
  return blocks;
}

/** `sql` without its comments, and each `CREATE TABLE` in it up to its name, also a second one in a block. */
function readStatements(sql: string) {
  const statements = sql.split('\n').map(withoutComment).join('\n');
  return { statements, tables: [...statements.matchAll(new RegExp(CREATE_TABLE, 'gi'))] };
}

/** The names of the tables `schema` defines. */
export function definedTables(schema: ClientSchema): string[] {
  return [...new Set(readStatements(schema.sql).tables.flatMap((it) => storedName(it) ?? []))];
}

/**
 * Throws `ClientSchemaError` for a schema that declares a table of the library, has a name twice or names an
 * entity table it does not define.
 */
function checkSchema(schema: ClientSchema): void {
  const { statements, tables: matches } = readStatements(schema.sql);
  // A match followed by a dot named the schema, not the table.
  const qualified = matches.find((match) =>
    /^\s*\./.test(match.input.slice(match.index + match[0].length))
  );
  if (qualified !== undefined) {
    throw new ClientSchemaError(
      `[store] the schema qualifies a table with "${storedName(qualified)}": write the bare table ` +
        'name in CREATE TABLE'
    );
  }
  const declared = matches.map(storedName);
  // `guardDdl` would have Postgres skip the second one, with its columns or its unique constraint.
  const names = [...declared, ...[...statements.matchAll(CREATE_INDEX)].map(storedName)];
  const repeated = names.filter((name, index) => names.indexOf(name) !== index);
  if (repeated.length > 0) {
    throw new ClientSchemaError(
      `[store] the schema's sql creates ${repeated.join(', ')} more than once: give each table and ` +
        'index a name of its own'
    );
  }
  const reserved = LIBRARY_TABLES.filter((table) => declared.includes(table));
  if (reserved.length > 0) {
    throw new ClientSchemaError(
      `[store] the schema declares ${reserved.join(', ')}, which the library creates: remove the ` +
        'CREATE TABLE statement and its indexes from the schema'
    );
  }
  const missing = Object.keys(schema.entities).filter((table) => !declared.includes(table));
  if (missing.length > 0) {
    throw new ClientSchemaError(
      `[store] the schema's entities name ${missing.join(', ')}, which its sql does not define: add ` +
        'the CREATE TABLE statement, or remove the name'
    );
  }
  for (const [table, entity] of Object.entries(schema.entities)) {
    const parent = typeof entity === 'object' ? entity.parent?.table : undefined;
    if (parent !== undefined && !Object.hasOwn(schema.entities, parent)) {
      throw new ClientSchemaError(
        `[store] the schema's entities name ${parent}, the parent of ${table}, which is not one of ` +
          'them: add it, or correct the name'
      );
    }
  }
}

type Tables = ReadonlyMap<string, TableFacts>;

/** Throws `ClientSchemaError` when `entities` name a column that its table does not have. */
function checkEntityColumns({ entities }: ClientSchema, tables: Tables): void {
  for (const [table, entity] of Object.entries(entities)) {
    const named = typeof entity === 'object' ? [entity.id, entity.parent?.column] : [entity];
    const missing = named.find(
      (it) => it !== undefined && !tables.get(table)?.columns.includes(it)
    );
    if (missing !== undefined) {
      throw new ClientSchemaError(
        `[store] the schema's entities name the column ${missing} of ${table}, which the table does ` +
          'not have: correct the name, or add the column'
      );
    }
  }
}

/**
 * Throws `ClientSchemaError` when one of `tables`, which the engine held before the boot, lacks a column that
 * `schema` gives it: `guardDdl` leaves such a table as it is. Postgres reads the schema: it creates the tables
 * once more, beside the others, and the rollback removes them.
 */
async function checkRestored(
  tx: PgliteTransaction,
  schema: ClientSchema,
  tables: Tables
): Promise<void> {
  await tx.exec(`SAVEPOINT restored;
    CREATE SCHEMA statebloom_fresh;
    SELECT set_config('search_path', 'statebloom_fresh, ' || current_setting('search_path'), true);`);
  await applyBootSchema(tx, schema);
  const fresh = await readTables(tx);
  await tx.exec('ROLLBACK TO restored');
  const missing = [...fresh].flatMap(([table, { columns }]) =>
    columns
      .filter((column) => !tables.get(table)?.columns.includes(column))
      .map((column) => `${table}.${column}`)
  );
  if (missing.length > 0) {
    throw new ClientSchemaError(
      `[store] the database was opened with tables that lack ${missing.join(', ')}, which the schema ` +
        'defines: open a dump made with this schema, or an empty database'
    );
  }
}

/** `line` without the `--` comment at its end; two hyphens inside quotes are none. */
function withoutComment(line: string): string {
  return line.replace(/^((?:[^'"-]|-(?!-)|'[^']*'|"[^"]*")*)--.*$/, '$1').trim();
}

/**
 * Partition the guarded DDL into boot-critical statements and deferrable ones.
 *
 * Deferred: non-unique `CREATE INDEX` statements. These are pure read-path performance and can
 * never be an `ON CONFLICT` arbiter, so building them after first paint cannot affect correctness,
 * only query speed on a not-yet-indexed (and, at cold boot, empty) table.
 *
 * Boot: everything else, i.e. every `CREATE TABLE` (with its inline PRIMARY KEY) and every
 * `CREATE UNIQUE INDEX`. Unique indexes are kept synchronous because an app's sync apply path can
 * target them in `ON CONFLICT` for composite-keyed join tables; deferring them
 * would break the first sync batch.
 *
 * A `CREATE INDEX` statement may span lines: it runs from its `CREATE INDEX` line to the
 * line that ends in `;` once its comment is left out, so each deferred entry is a self-contained statement and removing it from
 * its table block leaves the block valid.
 */
export function partitionSchemaDdl(guardedSql: string): { boot: string; deferred: string[] } {
  const bootLines: string[] = [];
  const deferred: string[] = [];
  let pending: string[] | null = null;
  for (const line of guardedSql.split('\n')) {
    const trimmed = line.trim();
    // After guarding, a non-unique index statement starts `CREATE INDEX IF NOT EXISTS ...`; a unique
    // one starts `CREATE UNIQUE INDEX IF NOT EXISTS ...` (does not match, so it stays in boot).
    if (pending === null && /^CREATE\s+INDEX\s/i.test(trimmed)) pending = [];
    if (pending === null) {
      bootLines.push(line);
      continue;
    }
    pending.push(trimmed);
    if (withoutComment(trimmed).endsWith(';')) {
      deferred.push(pending.join('\n')); // on one line, a comment would hide what follows it
      pending = null;
    }
  }
  if (pending !== null) deferred.push(pending.join('\n'));
  return { boot: bootLines.join('\n'), deferred };
}

/**
 * Load the boot-critical schema (the library's `statebloom_intents`, then the tables and unique indexes) and return
 * the deferrable non-unique index statements for the caller to create off the cold-boot path.
 * Tables are exec'd as per-table blocks, never one giant exec (see splitSchemaBlocks); inside a
 * transaction too, where the same stack limit applies. `engine` may be a `PgliteTransaction`.
 */
export async function applyBootSchema(
  engine: Pick<PgliteEngine, 'exec'>,
  schema: ClientSchema
): Promise<string[]> {
  checkSchema(schema);
  await engine.exec(CREATE_INTENTS_TABLE);
  const { boot, deferred } = partitionSchemaDdl(guardDdl(schema.sql));
  for (const block of splitSchemaBlocks(boot)) await engine.exec(block);
  return deferred;
}

/**
 * Create the deferred non-unique read-path indexes of `partitionSchemaDdl` in one transaction, each in
 * its own small exec (see `splitSchemaBlocks`).
 */
export async function createDeferredIndexes(
  engine: PgliteEngine,
  statements: ReadonlyArray<string>
): Promise<void> {
  if (statements.length === 0) return;
  await engine.transaction(async (tx) => {
    for (const stmt of statements) await tx.exec(stmt);
  });
}

/**
 * Load the full client schema: the boot-critical part in one transaction, then the deferred indexes.
 * A mistake in the schema throws `ClientSchemaError`, and nothing is created. So does a table that `engine`
 * holds already and that lacks a column of the schema.
 */
export async function applySchema(engine: PgliteEngine, schema: ClientSchema): Promise<void> {
  await loadSchema(engine, schema);
}

/** {@link applySchema}, giving the tables the database has then. */
export async function loadSchema(engine: PgliteEngine, schema: ClientSchema): Promise<Tables> {
  const { deferred, tables: loaded } = await engine.transaction(async (tx) => {
    const before = await readTables(tx);
    const indexes = await applyBootSchema(tx, schema);
    const tables = await readTables(tx);
    if (definedTables(schema).some((table) => before.has(table))) {
      await checkRestored(tx, schema, tables);
    }
    checkEntityColumns(schema, tables);
    return { deferred: indexes, tables };
  });
  await createDeferredIndexes(engine, deferred);
  return loaded;
}
