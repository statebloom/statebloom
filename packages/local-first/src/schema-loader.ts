// Loads a caller-injected client DDL into the engine and stamps a schema version, so a stale local
// database (one whose schema no longer matches the DDL) is detected and discarded on boot. The DDL
// is a parameter: this loader carries no app-specific schema; the consumer supplies it.
import type { Intent } from '@statebloom/boundaries';
import type { PgliteEngine, PgliteTransaction } from './engine.js';
import { copyStaleRowsToQuarantine, DROP_QUARANTINE_TABLE } from './intent/quarantine.js';
import { intentFromRow, mapRows } from './intent/store.js';
import { SchemaDowngradeError } from './schema-downgrade.js';
import {
  CREATE_META_TABLE,
  DDL_HASH_KEY,
  OWNER_KEY,
  readStamp,
  SCHEMA_VERSION_KEY,
  storedSchemaVersion,
  tableExists,
} from './store-meta.js';
import { StoreOwnerError } from './store-owner.js';

/**
 * A client schema: the DDL a consumer injects plus the version that signals "this DDL changed
 * shape".
 *
 * DDL contract: `sql` is a sequence of `CREATE TABLE`, `CREATE INDEX` and
 * `CREATE UNIQUE INDEX` statements, each terminated by `;`, with `--` comment lines allowed.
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
export interface ClientSchema {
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

/**
 * The only domain tables created synchronously on the cold-boot path. Everything else is
 * created on first reference by the lazy engine wrapper (see lazy-tables.ts). `intents` is the
 * write-path log the coordinator rehydrates via `loadIntents` before the `ready` event, so it must
 * exist by then; `statebloom_meta` (the version stamp) is created separately by `stampSchema`.
 */
export const BOOT_CRITICAL_TABLES = ['intents'] as const;

/**
 * The table name a per-table DDL block declares, or null if the block has no `CREATE TABLE`. The
 * name is the one Postgres stores: an unquoted identifier folded to lower case, a double-quoted one
 * verbatim (`""` unescaped), so it matches the `relation "<name>" does not exist` message the lazy
 * wrapper keys on.
 */
export function parseTableName(block: string): string | null {
  const match =
    /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_$]*))/i.exec(
      block
    );
  if (!match) return null;
  if (match[1] !== undefined) return match[1].replaceAll('""', '"');
  return match[2]?.toLowerCase() ?? null;
}

/** `name` as a double-quoted Postgres identifier. */
function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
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

/**
 * Create the stamp table and write the schema's version and DDL hash (idempotent). `engine` may be
 * a `PgliteTransaction`, so the stamp commits with the rest of a schema boot.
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
 * line that ends in `;`, so each deferred entry is a self-contained statement and removing it from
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
    if (trimmed.endsWith(';')) {
      deferred.push(pending.join(' '));
      pending = null;
    }
  }
  if (pending !== null) deferred.push(pending.join(' '));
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
 * Load the boot-critical schema (tables + unique indexes + the version stamp) and return the
 * deferrable non-unique index statements for the caller to create off the cold-boot path.
 * Tables are exec'd as per-table blocks, never one giant exec; see splitSchemaBlocks. `engine` may
 * be a `PgliteTransaction`.
 */
export async function loadSchemaBoot(
  engine: Pick<PgliteEngine, 'exec'>,
  schema: ClientSchema
): Promise<string[]> {
  const deferred = await createBootTables(engine, schema);
  await stampSchema(engine, schema);
  return deferred;
}

/** Create the deferred non-unique read-path indexes. Each is exec'd alone (small + crash-safe). */
export async function loadDeferredIndexes(
  engine: PgliteEngine,
  statements: ReadonlyArray<string>
): Promise<void> {
  for (const stmt of statements) {
    await engine.exec(stmt);
  }
}

/**
 * Load the full client schema (boot-critical + deferred indexes). Used by tests and any caller
 * that does not need the deferred-index optimization.
 */
export async function loadSchema(engine: PgliteEngine, schema: ClientSchema): Promise<void> {
  const deferred = await loadSchemaBoot(engine, schema);
  await loadDeferredIndexes(engine, deferred);
}

export async function readSchemaVersion(
  engine: Pick<PgliteEngine, 'query'>
): Promise<number | null> {
  const value = await readStamp(engine, SCHEMA_VERSION_KEY);
  return value === null ? null : Number(value);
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
  /**
   * Number of rows the stale `intents` log held before the drop, leaving out `superseded` and
   * `abandoned` rows: the unsent, load-shed or rejected-awaiting-ack user writes the discard would
   * otherwise lose silently. 0 when nothing was discarded or the log was empty/absent. It is
   * `preservedIntents.length + quarantined`.
   */
  intentCount: number;
  /**
   * The stale log's rows that still parse as intents, in log order, without the `superseded` and
   * `abandoned` ones, which are dropped with the table: enough to tell the user about them. An
   * intent alone is less than its row, which also holds its workspace and the server's version of a
   * conflict, so the log is not restored from these: `upgradeSchema` and `bootCoordinator`'s
   * `schema` write the rows back whole.
   */
  preservedIntents: ReadonlyArray<Intent<Partial<Record<string, unknown>>>>;
  /** The schema version stamped in the local DB before the check, or null if it was never stamped. */
  priorVersion: number | null;
  /**
   * Number of stale log rows that did not parse as intents (a column missing from an old-shape
   * table, a `status` this version does not know). Each was copied whole to the intent quarantine
   * before the drop; see `readQuarantinedIntents`. 0 when nothing was discarded.
   */
  quarantined: number;
  /** Why the tables were dropped, or null when nothing was discarded. */
  reason: SchemaDiscardReason | null;
}

/** One row of a stale intent log, kept whole so `restoreIntentRow` can write it back unchanged. */
interface PreservedIntentRow {
  readonly conflictSnapshot: unknown;
  readonly intent: Intent<Partial<Record<string, unknown>>>;
  readonly workspaceId: string; // parse-once-exempt: raw DB column written back unchanged on restore
}

/**
 * Check the store's owner stamp against `userId` and adopt `userId` when there is none: a store
 * created before the stamp existed, or a fresh one. A stamp naming another user throws
 * `StoreOwnerError` and writes nothing, unless `takeOver` is given: then every table of that schema,
 * the intent quarantine and the stamp are dropped first, the other user's unsent and quarantined
 * writes with them, and `userId` adopts the emptied store. `engine` may be a `PgliteTransaction`;
 * run it in one with the schema load so an interrupted takeover leaves the other user's store as it
 * was.
 */
export async function claimStoreOwner(
  engine: Pick<PgliteEngine, 'exec' | 'query'>,
  userId: string, // parse-once-exempt: the application's opaque user id, compared for equality only
  takeOver?: ClientSchema
): Promise<void> {
  const owner = (await tableExists(engine, 'statebloom_meta'))
    ? await readStamp(engine, OWNER_KEY)
    : null;
  if (owner === userId) return;
  if (owner !== null) {
    if (takeOver === undefined) throw new StoreOwnerError();
    await dropSchemaTables(engine, takeOver);
    await engine.exec(DROP_QUARANTINE_TABLE);
    await engine.exec('DROP TABLE statebloom_meta CASCADE;');
  }
  await engine.exec(CREATE_META_TABLE);
  await engine.query('INSERT INTO statebloom_meta (key, value) VALUES ($1, $2)', [
    OWNER_KEY,
    userId,
  ]);
}

/** Drop every table `schema` defines. Each drop is its own small exec (see splitSchemaBlocks). */
async function dropSchemaTables(
  engine: Pick<PgliteEngine, 'exec'>,
  schema: ClientSchema
): Promise<void> {
  // Table names come from the injected DDL via `parseTableName`; they are quoted so a case-sensitive
  // name drops the table that was created. CASCADE clears any dependent objects.
  for (const name of buildTableBlocks(guardDdl(schema.sql)).keys()) {
    await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(name)} CASCADE;`);
  }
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

/** `discardStaleSchema`, also returning the preserved log rows with their workspace and conflict. */
async function discardStale(
  engine: Pick<PgliteEngine, 'exec' | 'query'>,
  schema: ClientSchema
): Promise<{ check: StaleSchemaCheck; rows: ReadonlyArray<PreservedIntentRow> }> {
  const priorVersion = await storedSchemaVersion(engine);
  const reason = priorVersion === null ? null : await staleReason(engine, schema, priorVersion);
  if (reason === null) {
    return {
      check: {
        priorVersion,
        discarded: false,
        reason,
        intentCount: 0,
        preservedIntents: [],
        quarantined: 0,
      },
      rows: [],
    };
  }
  // Read the log before it is dropped. Each row is read whole as jsonb, so no statement names a
  // column an old-shape table may lack; a row missing a column fails `intentFromRow` and is copied
  // to the quarantine by its `ctid`, which every table has. The `ctid` is added to the row read
  // (no column can be named `ctid`); the row contract ignores it. An absent `intents` table yields
  // no rows.
  const logRows = (await tableExists(engine, 'intents'))
    ? (
        await engine.query<{ ctid: string; intent: Record<string, unknown> }>(
          "SELECT ctid::text AS ctid, to_jsonb(i) AS intent FROM intents i ORDER BY to_jsonb(i) -> 'ts'"
        )
      ).rows.map(({ ctid, intent }): Record<string, unknown> & { ctid: string } => ({
        ...intent,
        ctid,
      }))
    : [];
  const { parsed, unparseable } = mapRows(logRows, (raw) => ({
    intent: intentFromRow<Record<string, unknown>>(raw),
    // Both are validated by `intentFromRow`'s parse.
    workspaceId: raw['workspace_id'] as string,
    conflictSnapshot: raw['conflict_snapshot'] ?? null,
  }));
  // A superseded or abandoned write is never sent and no longer overlays, so it goes with the table.
  const rows = parsed.filter(
    ({ intent }) => intent.status !== 'superseded' && intent.status !== 'abandoned'
  );
  await copyStaleRowsToQuarantine(
    engine,
    unparseable.map(({ raw, reason: failure }) => ({ key: raw.ctid, reason: failure })),
    priorVersion
  );
  await dropSchemaTables(engine, schema);
  // Only the schema stamp goes; the owner stamp stays, so bumping the schema version does not let
  // another user adopt the store.
  await engine.exec(
    `DELETE FROM statebloom_meta WHERE key IN ('${SCHEMA_VERSION_KEY}', '${DDL_HASH_KEY}');`
  );
  return {
    check: {
      priorVersion,
      discarded: true,
      reason,
      intentCount: rows.length + unparseable.length,
      preservedIntents: rows.map((row) => row.intent),
      quarantined: unparseable.length,
    },
    rows,
  };
}

/**
 * Stale-cache reset. Read the local DB's stamped schema version and DDL hash; if the version is
 * present and lower than `schema.version`, or equal with a stamped hash that differs from the hash
 * of `schema.sql`, drop every table this schema defines and delete the version and hash stamp so
 * the stale local DB is physically discarded before the boot path recreates it from the current
 * DDL. The owner stamp (`claimStoreOwner`) and the intent quarantine are kept.
 * The hash catches a DDL change whose version was not bumped. A database stamped before the hash
 * existed has none to compare and is judged on its version alone. A stamped version higher than
 * `schema.version` means a newer version of the application wrote the store: this throws
 * `SchemaDowngradeError` and changes nothing.
 *
 * Why this is required: the client schema loads with `CREATE TABLE IF NOT EXISTS` (so warm re-runs
 * are idempotent), which means a column added to an existing table (e.g.
 * `intents.conflict_snapshot`) is invisible to an engine whose local table predates it. The stale
 * table survives and the boot-time `loadConflicts` query fails with `column "conflict_snapshot"
 * does not exist`. The version stamp is the "discard on shape change" signal, and this function is
 * what acts on it.
 *
 * The intent log is the only copy of user writes not yet on the server, and this drops it. To
 * upgrade a store, call `upgradeSchema`, or boot with `bootCoordinator`'s `schema`: both write every
 * row back as it was, in the transaction that drops it. This function is for a caller that means to
 * lose the log: it returns the intents (`preservedIntents`, `intentCount`) so the caller can report
 * them, without the server's version of a conflict, and on an engine each statement commits on its
 * own, so an interruption loses them too. A row that does not parse as an intent is copied whole to
 * the intent quarantine before the drop (`quarantined`; `readQuarantinedIntents`); a death between
 * the copy and the drop leaves it in `intents` too, to be copied again by the next discard.
 *
 * A fresh DB (no prior stamp) and a DB already at the current version and DDL are left untouched:
 * there is nothing stale to drop, so cached rows survive (the warm-boot path). */
export async function discardStaleSchema(
  engine: Pick<PgliteEngine, 'exec' | 'query'>,
  schema: ClientSchema
): Promise<StaleSchemaCheck> {
  return (await discardStale(engine, schema)).check;
}

/**
 * Write a preserved log row back as it was: same workspace, status, server revision and
 * `conflict_snapshot`, so a surfaced conflict comes back as a conflict and not as a plain reject.
 */
async function restoreIntentRow(
  engine: Pick<PgliteEngine, 'query'>,
  { intent, workspaceId, conflictSnapshot }: PreservedIntentRow
): Promise<void> {
  await engine.query(
    `INSERT INTO intents
       (id, entity_id, workspace_id, change, expected_revision, audit_label, status, server_revision, conflict_snapshot, ts)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9::jsonb, $10)`,
    [
      intent.id,
      intent.entityId,
      workspaceId,
      JSON.stringify(intent.change),
      intent.expectedRevision,
      intent.auditLabel,
      intent.status,
      intent.serverRevision ?? null,
      conflictSnapshot === null ? null : JSON.stringify(conflictSnapshot),
      intent.ts,
    ]
  );
}

/**
 * `discardStaleSchema`, then create the boot-critical tables, write the preserved intent log back
 * row by row and stamp the version last, all in `tx`.
 */
async function rebuildSchema(
  tx: PgliteTransaction,
  schema: ClientSchema
): Promise<{ check: StaleSchemaCheck; deferred: ReadonlyArray<string> }> {
  const { check, rows } = await discardStale(tx, schema);
  const deferred = await createBootTables(tx, schema);
  for (const row of rows) await restoreIntentRow(tx, row);
  await stampSchema(tx, schema);
  return { check, deferred };
}

/**
 * Bring a store to `schema` for a caller that boots without `bootCoordinator`'s `schema` option, in
 * place of `loadSchema`: a stale store is discarded and recreated as `discardStaleSchema` and
 * `loadSchema` do, and every row of its intent log is written back as it was (workspace, status,
 * revisions, and the server's version of a conflict still to be resolved). A fresh store is created
 * and a current one left alone. It is one transaction but for the deferred indexes: an interruption,
 * or a row the new DDL refuses, leaves the previous schema with its log. A store a newer version
 * wrote throws `SchemaDowngradeError`. Returns what was found; the log needs no restoring.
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
 * `StoreOwnerError` before anything is dropped; with `takeOver`, that user's store is dropped and
 * `userId` adopts it), `discardStaleSchema` (a store of a newer schema version throws
 * `SchemaDowngradeError`; unparseable log rows go to the quarantine), create the boot-critical
 * tables, write the preserved intent log back, then stamp the new version last. An interruption or a
 * failed statement anywhere in that unit rolls all of it back, leaving the previous schema with its
 * intent log, quarantine and owner stamp for the next boot to retry; once it commits, the new schema
 * holds the preserved log. The deferred non-unique indexes are created after the commit: a boot that
 * stops before them leaves a current, stamped schema, and the next boot creates them. Returns the
 * stale-cache check.
 */
export async function bootSchema(
  engine: PgliteEngine,
  schema: ClientSchema,
  userId: string, // parse-once-exempt: the application's opaque user id, compared for equality only
  takeOver = false
): Promise<StaleSchemaCheck> {
  const { check, deferred } = await engine.transaction(async (tx) => {
    await claimStoreOwner(tx, userId, takeOver ? schema : undefined);
    return rebuildSchema(tx, schema);
  });
  await loadDeferredIndexes(engine, deferred);
  return check;
}

/**
 * Delete the store's data in one transaction: every table `schema` defines, the `intents` log among
 * them, the intent quarantine, and `statebloom_meta` with the owner stamp, so the next boot adopts
 * its user. This is the stale-schema discard without the preservation of the log. The tables are
 * recreated by the next schema load.
 */
export async function wipeSchema(engine: PgliteEngine, schema: ClientSchema): Promise<void> {
  await engine.transaction(async (tx) => {
    await dropSchemaTables(tx, schema);
    await tx.exec(DROP_QUARANTINE_TABLE);
    await tx.exec('DROP TABLE IF EXISTS statebloom_meta CASCADE;');
  });
}
