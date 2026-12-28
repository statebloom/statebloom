// Loads a caller-injected client DDL into the engine and stamps a schema version, so a stale local
// database (one whose schema no longer matches the DDL) is detected and discarded on boot. The DDL
// is a parameter: this loader carries no app-specific schema; the consumer supplies it.
import type { WorkspaceId } from '@statebloom/core';
import { ClientSchemaError } from './client-schema-error.js';
import type { PgliteEngine, PgliteTransaction } from './engine.js';
import { canonicalId } from './id-key.js';
import { DROP_QUARANTINE_TABLE } from './intent/quarantine.js';
import { ensureIntentsTable, INTENTS_TABLE, intentsVersion } from './intent/table.js';
import { finishRevocations, type FinishedRevocations } from './revocation.js';
import { SchemaDowngradeError } from './schema-downgrade.js';
import {
  CREATE_META_TABLE,
  DDL_HASH_KEY,
  OWNER_KEY,
  readSchemaVersion,
  readStamp,
  SCHEMA_TABLES_KEY,
  SCHEMA_VERSION_KEY,
  tableExists,
  WORKSPACE_KEY,
} from './store-meta.js';
import { StoreOwnerError, StoreWorkspaceError } from './store-owner.js';
import {
  DROP_STAGED_ROWS,
  dropTables,
  holdsUnknownTable,
  LIBRARY_TABLES,
  managedTables,
  quoteLiteral,
  STAGED_ROWS_TABLE,
} from './store-tables.js';

/** A table that takes writes, in {@link EntityTables}, when more is to be said than its id column. */
export interface EntityTable {
  /** The column that holds the id of the table's rows. */
  readonly id: string;
  /**
   * The column that holds the id of the row each row belongs to, and the table of that row, itself one
   * of `entities`: `{ column: 'task_id', table: 'tasks' }` for comments. A write whose `change` names a
   * parent is then not sent while the create of that parent waits for the server's answer. When the
   * server refuses that create, the write is refused with it and listed by `listRejects`. Without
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
 * A client schema: the DDL a consumer injects, the version that signals "this DDL changed shape",
 * and the tables that take writes.
 *
 * The library creates its own tables: `intents` (the log of the writes made on this device),
 * `statebloom_meta` and `statebloom_intent_quarantine`. A `sql` that declares one of them is
 * refused with `ClientSchemaError`, and so is a name in `entities` that `sql` does not define, and a
 * parent table that `entities` does not name.
 *
 * Write the schema with `satisfies ClientSchema`, so that the names in `entities` stay in its type.
 * `Table` is then those names, and `emit` takes no other. The page needs only that type:
 * `createStore<keyof typeof schema.entities>`.
 *
 * DDL contract: `sql` is a sequence of `CREATE TABLE`, `CREATE INDEX` and
 * `CREATE UNIQUE INDEX` statements, each terminated by `;`, with `--` comments allowed, on a line of
 * their own or at the end of one.
 * Statement keywords are matched case-insensitively. A table name may be unquoted (folded to lower
 * case, as Postgres does) or double-quoted (case preserved); schema-qualified names are not
 * supported. Each table's statement plus its indexes form one block, and blocks are separated by a
 * blank line; a blank line inside a `CREATE TABLE` splits it. An index statement may span lines.
 *
 * The version is the consumer's, bumped alongside its DDL: a column added to an existing table is
 * invisible to `CREATE TABLE IF NOT EXISTS`, so `discardStaleSchema` compares the stamped version
 * with this one to detect a stale local database. It only goes up: a store stamped with a higher
 * version is refused with `SchemaDowngradeError`. The kernel owns neither value. It also stamps a
 * hash of `sql` next to the version, so a DDL change under an unchanged version is detected too.
 */
export interface ClientSchema<Table extends string = string> {
  /** The tables that take writes, by the name Postgres stores; see {@link EntityTables}. */
  readonly entities: EntityTables<Table>;
  readonly sql: string;
  readonly version: number;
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

// Wrap the generated bare DDL defensively so re-running on an already-populated DB is a
// no-op rather than an error (warm boot re-runs the loader; IF NOT EXISTS makes it idempotent).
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

function tableName([, quoted, plain]: RegExpMatchArray): string | null {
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
  return match === null ? null : tableName(match);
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

/**
 * A 64-bit FNV-1a hash (16 hex digits) of the DDL with comment lines dropped and whitespace
 * collapsed, so reformatting or re-commenting the DDL does not read as a schema change. Not a
 * security boundary: it only has to differ when the DDL's statements do.
 */
export function hashDdl(sql: string): string {
  const normalized = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join(' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  const prime = BigInt('0x100000001b3');
  let hash = BigInt('0xcbf29ce484222325');
  for (let i = 0; i < normalized.length; i++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(normalized.charCodeAt(i))) * prime);
  }
  return hash.toString(16).padStart(16, '0');
}

/** The names of the tables `schema` defines. */
export function definedTables(schema: ClientSchema): string[] {
  return [...buildTableBlocks(guardDdl(schema.sql)).keys()];
}

/**
 * Throws `ClientSchemaError` for a schema that declares a table of the library or names an entity
 * table it does not define. Every `CREATE TABLE` counts, also a second one in a block, which
 * `definedTables` does not see.
 */
function checkSchema(schema: ClientSchema): void {
  const statements = splitSchemaBlocks(schema.sql).join('\n');
  const declared = [...statements.matchAll(new RegExp(CREATE_TABLE, 'gi'))].map(tableName);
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

/**
 * Create the stamp table and write the schema's version and DDL hash (idempotent). The schema's
 * tables are added to the store's table inventory, which keeps those of earlier versions so that a
 * takeover or a wipe can drop them. An inventory is started only in a store where `schema` accounts
 * for every table; otherwise it would silently miss one. `engine` may be a `PgliteTransaction`, so
 * the stamp commits with the rest of a schema boot.
 */
export async function stampSchema(
  engine: Pick<PgliteEngine, 'exec'>,
  schema: ClientSchema
): Promise<void> {
  await engine.exec(CREATE_META_TABLE);
  await engine.exec(
    `INSERT INTO statebloom_meta (key, value)
     VALUES ('${SCHEMA_VERSION_KEY}', '${schema.version}'), ('${DDL_HASH_KEY}', '${hashDdl(schema.sql)}')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;`
  );
  const tables = definedTables(schema);
  await engine.exec(
    `INSERT INTO statebloom_meta (key, value)
     SELECT '${SCHEMA_TABLES_KEY}', ${quoteLiteral(JSON.stringify(tables))}
     WHERE EXISTS (SELECT 1 FROM statebloom_meta WHERE key = '${SCHEMA_TABLES_KEY}')
        OR NOT ${holdsUnknownTable(tables)}
     ON CONFLICT (key) DO UPDATE SET value = (
       SELECT COALESCE(jsonb_agg(DISTINCT name), '[]')::text
       FROM jsonb_array_elements_text(statebloom_meta.value::jsonb || EXCLUDED.value::jsonb) AS t(name)
     );`
  );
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
 * Create the boot-critical tables and unique indexes without stamping, and return the deferrable
 * non-unique index statements. Tables are exec'd as per-table blocks, never one giant exec (see
 * splitSchemaBlocks); inside a transaction too, where the same stack limit applies.
 */
async function createBootTables(
  engine: Pick<PgliteEngine, 'exec'>,
  schema: ClientSchema
): Promise<string[]> {
  const { boot, deferred } = partitionSchemaDdl(guardDdl(schema.sql));
  for (const block of splitSchemaBlocks(boot)) {
    await engine.exec(block);
  }
  return deferred;
}

/**
 * Load the boot-critical schema (the library's `intents`, the tables + unique indexes, then the
 * version stamp), drop what an interrupted sync batch left beside its table, and return the deferrable non-unique index statements for the caller to create off
 * the cold-boot path.
 * Tables are exec'd as per-table blocks, never one giant exec; see splitSchemaBlocks. `engine` may
 * be a `PgliteTransaction`.
 */
export async function loadSchemaBoot(
  engine: Pick<PgliteEngine, 'exec' | 'query'>,
  schema: ClientSchema
): Promise<string[]> {
  checkSchema(schema);
  await ensureIntentsTable(engine);
  await engine.exec(DROP_STAGED_ROWS);
  const deferred = await createBootTables(engine, schema);
  await stampSchema(engine, schema);
  return deferred;
}

/** The name in a guarded non-unique `CREATE INDEX`, as it is written. */
const DEFERRED_INDEX =
  /\bCREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+("(?:[^"]|"")+"|[\w$\u0080-\uffff]+)/gi;

/**
 * Create the deferred non-unique read-path indexes of `partitionSchemaDdl`, unless the store has them
 * all. They are created in one transaction, which writes to storage as often for many as for one, and
 * each in its own small exec (see `splitSchemaBlocks`).
 */
export async function loadDeferredIndexes(
  engine: PgliteEngine,
  statements: ReadonlyArray<string>
): Promise<void> {
  if (statements.length === 0) return;
  const names = statements.map((stmt) => Array.from(stmt.matchAll(DEFERRED_INDEX), ([, it]) => it));
  if (names.every((it) => it.length > 0)) {
    const { rows } = await engine.read<{ present: boolean }>(
      'SELECT bool_and(to_regclass(name) IS NOT NULL) AS present FROM unnest($1::text[]) AS name',
      [names.flat()]
    );
    if (rows[0]?.present === true) return;
  }
  await engine.transaction(async (tx) => {
    for (const stmt of statements) await tx.exec(stmt);
  });
}

/**
 * Load the full client schema (boot-critical + deferred indexes). Used by tests and any caller
 * that does not need the deferred-index optimization.
 */
export async function loadSchema(engine: PgliteEngine, schema: ClientSchema): Promise<void> {
  const deferred = await loadSchemaBoot(engine, schema);
  await loadDeferredIndexes(engine, deferred);
}

/**
 * Why a stale-schema check discarded the local tables: `'version'` when the stamped version is
 * lower than the schema's, `'ddl-hash'` when it is the same and the stamped DDL hash differs.
 */
export type SchemaDiscardReason = 'ddl-hash' | 'version';

/** Outcome of the stale-cache check. */
export interface StaleSchemaCheck {
  /** True when a version or DDL-hash mismatch was found and the local schema tables were dropped. */
  discarded: boolean;
  /** The schema version stamped in the local DB before the check, or null if it was never stamped. */
  priorVersion: number | null;
  /** Why the tables were dropped, or null when nothing was discarded. */
  reason: SchemaDiscardReason | null;
}

/**
 * Check the store's owner and workspace stamps against `userId` and `workspaceId`, and write those that
 * are missing: both in a fresh store, one or both in a store created before the stamp existed.
 *
 * A stamp naming another user throws `StoreOwnerError` and writes nothing, unless `takeOver` is given:
 * then every table of that schema and of the store's earlier schema versions, the intent log, its
 * quarantine and the stamps are dropped first, the other user's unsent and quarantined writes with them,
 * and `userId` adopts the emptied store for `workspaceId`.
 * A takeover also throws `StoreOwnerError` and writes nothing when the store has no table inventory
 * (see `stampSchema`) and holds a table `takeOver` does not define: it may be the other user's.
 *
 * In a store of `userId`, or one without an owner, a stamp naming another workspace throws
 * `StoreWorkspaceError` and writes nothing, with `takeOver` too: that is for the store of another user.
 * Two spellings of one UUID are the same workspace.
 *
 * `engine` may be a `PgliteTransaction`; run it in one with the schema load so an interrupted
 * takeover leaves the other user's store as it was.
 */
export async function claimStoreOwner(
  engine: Pick<PgliteEngine, 'exec' | 'query'>,
  userId: string, // parse-once-exempt: the application's opaque user id, compared for equality only
  workspaceId: WorkspaceId,
  takeOver?: ClientSchema
): Promise<void> {
  const isStamped = await tableExists(engine, 'statebloom_meta');
  const owner = isStamped ? await readStamp(engine, OWNER_KEY) : null;
  const isAnothers = owner !== null && owner !== userId;
  if (isAnothers) {
    if (takeOver === undefined) throw new StoreOwnerError();
    const { complete, tables } = await managedTables(engine, definedTables(takeOver));
    if (!complete) throw new StoreOwnerError();
    await dropTables(engine, [...tables, STAGED_ROWS_TABLE, INTENTS_TABLE]);
    await engine.exec(DROP_QUARANTINE_TABLE);
    await engine.exec('DROP TABLE statebloom_meta CASCADE;');
  } else {
    const workspace = isStamped ? await readStamp(engine, WORKSPACE_KEY) : null;
    if (workspace !== null && workspace !== canonicalId(workspaceId)) {
      throw new StoreWorkspaceError();
    }
    if (owner !== null && workspace !== null) return;
  }
  await engine.exec(CREATE_META_TABLE);
  if (isAnothers) {
    // Every managed table is gone, so the inventory restarts empty and complete. Without it, a
    // table the application created itself would read as unknown at the next stamp.
    await engine.query('INSERT INTO statebloom_meta (key, value) VALUES ($1, $2)', [
      SCHEMA_TABLES_KEY,
      '[]',
    ]);
  }
  await engine.query(
    `INSERT INTO statebloom_meta (key, value) VALUES ($1, $2), ($3, $4)
     ON CONFLICT (key) DO NOTHING`,
    [OWNER_KEY, userId, WORKSPACE_KEY, canonicalId(workspaceId)]
  );
}

/**
 * Whether the stamped schema differs from `schema`, and how. A stamped version higher than
 * `schema.version` throws `SchemaDowngradeError`: the store was written by a newer version.
 */
async function staleReason(
  engine: Pick<PgliteEngine, 'query'>,
  schema: ClientSchema,
  priorVersion: number
): Promise<SchemaDiscardReason | null> {
  if (priorVersion > schema.version) throw new SchemaDowngradeError();
  if (priorVersion < schema.version) return 'version';
  const priorHash = await readStamp(engine, DDL_HASH_KEY);
  return priorHash !== null && priorHash !== hashDdl(schema.sql) ? 'ddl-hash' : null;
}

/**
 * Stale-cache reset. Read the local DB's stamped schema version and DDL hash; if the version is
 * present and lower than `schema.version`, or equal with a stamped hash that differs from the hash
 * of `schema.sql`, drop every table this schema defines and delete the version and hash stamp so
 * the stale local DB is physically discarded before the boot path recreates it from the current
 * DDL. The library's own tables are kept, the intent log with every unsent write among them, and so
 * are the owner and workspace stamps (`claimStoreOwner`), the table inventory and a table of an earlier version
 * that this schema no longer defines. The hash catches a DDL change whose version was not bumped. A
 * database stamped before the hash existed has none to compare and is judged on its version alone.
 * A stamped version higher than `schema.version`, or an `intents` table of a later version of this
 * library, means a newer version of the application wrote the store: this throws
 * `SchemaDowngradeError` and changes nothing.
 *
 * A revocation the store has a record of (`evictProject`, `revokeWorkspace`) is finished first, in one
 * transaction, stale store or not: the rows it is told by are gone after the discard.
 *
 * Why this is required: the client schema loads with `CREATE TABLE IF NOT EXISTS` (so warm re-runs
 * are idempotent), which means a column added to an existing table is invisible to an engine whose
 * local table predates it. The stale table survives, and the first query of that column fails. The
 * version stamp is the "discard on shape change" signal, and this function is what acts on it.
 *
 * On an engine each statement of the discard commits on its own. `upgradeSchema`, and
 * `bootCoordinator`'s `schema`, discard and load in one transaction.
 *
 * A fresh DB (no prior stamp) and a DB already at the current version and DDL are left untouched:
 * there is nothing stale to drop, so cached rows survive (the warm-boot path). */
export async function discardStaleSchema(
  engine: PgliteEngine | PgliteTransaction,
  schema: ClientSchema
): Promise<StaleSchemaCheck> {
  return (await discardStale(engine, schema)).check;
}

/** `discardStaleSchema`, with the revocations it finished. */
async function discardStale(
  engine: PgliteEngine | PgliteTransaction,
  schema: ClientSchema
): Promise<{ check: StaleSchemaCheck; finished: FinishedRevocations }> {
  checkSchema(schema);
  await intentsVersion(engine); // refuses a table of a later version
  const priorVersion = await readSchemaVersion(engine);
  const reason = priorVersion === null ? null : await staleReason(engine, schema, priorVersion);
  const finished = await ('transaction' in engine
    ? engine.transaction(finishRevocations)
    : finishRevocations(engine));
  if (reason === null) return { check: { discarded: false, priorVersion, reason }, finished };
  // A table this schema no longer defines stays, since it may hold data only this store has; the
  // inventory keeps its name for a takeover or a wipe.
  await dropTables(engine, definedTables(schema));
  // Only the schema stamp goes; the owner and workspace stamps stay, so bumping the schema version does
  // not let another user, or another workspace, adopt the store.
  await engine.exec(
    `DELETE FROM statebloom_meta WHERE key IN ('${SCHEMA_VERSION_KEY}', '${DDL_HASH_KEY}');`
  );
  return { check: { discarded: true, priorVersion, reason }, finished };
}

/** What a schema boot found in the store. */
export interface SchemaBoot {
  readonly check: StaleSchemaCheck;
  /** The interrupted revocations it finished. */
  readonly finished: FinishedRevocations;
}

/** `discardStaleSchema`, then `loadSchemaBoot`, whose stamp comes last, all in `tx`. */
async function rebuildSchema(
  tx: PgliteTransaction,
  schema: ClientSchema
): Promise<SchemaBoot & { deferred: ReadonlyArray<string> }> {
  const found = await discardStale(tx, schema);
  return { ...found, deferred: await loadSchemaBoot(tx, schema) };
}

/**
 * Bring a store to `schema` for a caller that boots without `bootCoordinator`'s `schema` option, in
 * place of `loadSchema`: a stale store is discarded and recreated as `discardStaleSchema` and
 * `loadSchema` do, with its intent log untouched. A fresh store is created and a current one left
 * alone. An interrupted revocation is finished first, as there. It is one transaction but for the
 * deferred indexes: an interruption leaves the previous schema and its rows. A store a newer version
 * wrote throws `SchemaDowngradeError`. Returns what was found.
 */
export async function upgradeSchema(
  engine: PgliteEngine,
  schema: ClientSchema
): Promise<StaleSchemaCheck> {
  const { check, deferred } = await engine.transaction((tx) => rebuildSchema(tx, schema));
  await loadDeferredIndexes(engine, deferred);
  return check;
}

/**
 * Boot the client schema in one transaction: `claimStoreOwner` (another user's stamp throws
 * `StoreOwnerError` and another workspace's `StoreWorkspaceError` before anything is dropped; with
 * `takeOver`, another user's store is dropped and `userId` adopts it), finish the revocations it has a record of, on the tables as they are, discard a
 * stale schema as `discardStaleSchema` does (a store of a newer schema version throws
 * `SchemaDowngradeError`), create or upgrade the library's `intents`, create the boot-critical
 * tables, then stamp the new version last. An interruption or a failed statement anywhere in that
 * unit rolls all of it back, leaving the previous schema, stamps and records for the next boot to
 * retry. No step but a takeover and a revocation removes a row of the intent log. The deferred
 * non-unique indexes are created after the commit, in a transaction of their own: a boot that stops
 * before them leaves a current, stamped schema, and the next boot creates them. A boot that finds them
 * all runs none.
 */
export async function bootSchema(
  engine: PgliteEngine,
  schema: ClientSchema,
  userId: string, // parse-once-exempt: the application's opaque user id, compared for equality only
  workspaceId: WorkspaceId,
  takeOver = false
): Promise<SchemaBoot> {
  checkSchema(schema); // a mistake of the application's is told before any check of the store
  const { check, deferred, finished } = await engine.transaction(async (tx) => {
    await claimStoreOwner(tx, userId, workspaceId, takeOver ? schema : undefined);
    return rebuildSchema(tx, schema);
  });
  await loadDeferredIndexes(engine, deferred);
  return { check, finished };
}

/**
 * Delete the store's data in one transaction: every table `schema` or an earlier schema version of
 * the store defines, the `intents` log, the intent quarantine, and `statebloom_meta` with the owner
 * and workspace stamps, so the store belongs to whoever boots it next. The tables are recreated by the next schema load.
 *
 * A store without a table inventory (see `stampSchema`) that holds a table `schema` does not define
 * keeps that table and both stamps: the table may hold the owner's data of that workspace, so no other
 * user or workspace may adopt the store. Removing the data directory deletes them all.
 */
export async function wipeSchema(engine: PgliteEngine, schema: ClientSchema): Promise<void> {
  await engine.transaction(async (tx) => {
    const { complete, tables } = await managedTables(tx, definedTables(schema));
    await dropTables(tx, [...tables, STAGED_ROWS_TABLE, INTENTS_TABLE]);
    await tx.exec(DROP_QUARANTINE_TABLE);
    if (complete) {
      await tx.exec('DROP TABLE IF EXISTS statebloom_meta CASCADE;');
    } else if (await tableExists(tx, 'statebloom_meta')) {
      await tx.exec(
        `DELETE FROM statebloom_meta WHERE key NOT IN ('${OWNER_KEY}', '${WORKSPACE_KEY}');`
      );
    }
  });
}
