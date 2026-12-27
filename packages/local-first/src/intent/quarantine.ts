// The intent quarantine: `statebloom_intent_quarantine`, a library-owned table holding the `intents`
// rows that fail the kernel's row contract (`IntentRowSchema`, `store.ts`). Such a row cannot enter
// the in-memory log, so it is never sent; kept in `intents` the SQL overlay would still show it, and
// dropped with a stale table it would be lost. The quarantine keeps the whole row for the
// application to show, export or dismiss. The library creates the table on first use, as it does
// `statebloom_meta`; it is not part of the application's DDL. A stale-schema discard and a
// `teardown` eviction keep it; `wipeSchema` and a takeover drop it, revoking the workspace empties
// it, and revoking a project deletes the rows not known to be another project's
// (`evict-quarantine.ts`).
import type * as z from 'zod/mini';
import type { PgliteEngine, PgliteTransaction } from '../engine.js';
import { storedSchemaVersion, tableExists } from '../store-meta.js';

export const QUARANTINE_TABLE = 'statebloom_intent_quarantine';

export const DROP_QUARANTINE_TABLE = `DROP TABLE IF EXISTS ${QUARANTINE_TABLE};`;

const CREATE_QUARANTINE_TABLE = `CREATE TABLE IF NOT EXISTS ${QUARANTINE_TABLE} (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  intent jsonb NOT NULL,
  reason text NOT NULL,
  schema_version integer,
  quarantined_at bigint NOT NULL
);`;

/** One quarantined `intents` row, as {@link readQuarantinedIntents} returns it. */
export interface QuarantinedIntent {
  /** The quarantine entry's own id, which {@link deleteQuarantinedIntents} takes. */
  readonly id: number;
  /**
   * The whole original `intents` row as `to_jsonb` stored it, keyed by column name. The table keeps
   * every value exactly; read here, a number past `Number.MAX_SAFE_INTEGER` comes back rounded.
   */
  readonly intent: Readonly<Record<string, unknown>>;
  /** When the row was quarantined, in epoch milliseconds. */
  readonly quarantinedAt: number;
  /**
   * Why the row failed the intent row contract: each failing column with the Zod issue code, for
   * example `status (invalid_value), ts (invalid_type)`. It never holds a column's value.
   */
  readonly reason: string;
  /** The schema version stamped in the store while the row was in `intents`; null if none was. */
  readonly schemaVersion: number | null;
}

/** An `intents` row that failed the row contract, and why, ready to be quarantined. */
export interface QuarantineEntry<K> {
  /** What identifies the row in `intents` (its `ctid` or its `id`). */
  readonly key: K;
  readonly reason: string;
}

/** The fixed-terms reason for a failed row parse: which columns failed and how, never their values. */
export function describeRowFailure(error: z.core.$ZodError): string {
  const fields = error.issues.map((issue) => `${issue.path.map(String).join('.')} (${issue.code})`);
  return [...new Set(fields)].join(', ');
}

/**
 * Copy rows of `intents`, matched by `ctid`, to the quarantine, leaving `intents` as it is. Used by
 * the stale-schema discard, which drops the table afterwards in the same transaction. The copy is
 * `to_jsonb` of the stored row, so it needs no column to exist and keeps every value exactly.
 */
export async function copyStaleRowsToQuarantine(
  engine: Pick<PgliteEngine, 'exec' | 'query'>,
  entries: ReadonlyArray<QuarantineEntry<string>>,
  schemaVersion: number | null
): Promise<void> {
  if (entries.length === 0) return;
  await engine.exec(CREATE_QUARANTINE_TABLE);
  const at = Date.now();
  for (const { key, reason } of entries) {
    await engine.query(
      `INSERT INTO ${QUARANTINE_TABLE} (intent, reason, schema_version, quarantined_at)
       SELECT to_jsonb(i), $2, $3, $4 FROM intents i WHERE i.ctid = $1::tid`,
      [key, reason, schemaVersion, at]
    );
  }
}

/**
 * Move rows of `intents`, matched by `id`, to the quarantine in one transaction: each is copied
 * whole, with the store's stamped schema version, and deleted from `intents`. An interruption
 * leaves every row where it was.
 */
export async function moveLogRowsToQuarantine(
  engine: PgliteEngine,
  entries: ReadonlyArray<QuarantineEntry<unknown>>
): Promise<void> {
  await engine.transaction(async (tx: PgliteTransaction) => {
    await tx.exec(CREATE_QUARANTINE_TABLE);
    const schemaVersion = await storedSchemaVersion(tx);
    const at = Date.now();
    for (const { key, reason } of entries) {
      await tx.query(
        `INSERT INTO ${QUARANTINE_TABLE} (intent, reason, schema_version, quarantined_at)
         SELECT to_jsonb(i), $2, $3, $4 FROM intents i WHERE i.id = $1`,
        [key, reason, schemaVersion, at]
      );
      await tx.query('DELETE FROM intents WHERE id = $1', [key]);
    }
  });
}

/**
 * Every quarantined intent row, oldest first: the rows a schema discard or a boot could not restore
 * into the intent log. None of them was sent. An application shows them (for example "N changes
 * could not be restored"), lets the user export them, and removes them with
 * {@link deleteQuarantinedIntents}. Revoking the workspace deletes all of them, and revoking a
 * project those not known to be another project's. Empty when nothing was ever quarantined.
 */
export async function readQuarantinedIntents(
  engine: Pick<PgliteEngine, 'query'>
): Promise<ReadonlyArray<QuarantinedIntent>> {
  if (!(await tableExists(engine, QUARANTINE_TABLE))) return [];
  const res = await engine.query<QuarantinedIntent>(
    `SELECT id, intent, reason, schema_version AS "schemaVersion", quarantined_at AS "quarantinedAt"
       FROM ${QUARANTINE_TABLE} ORDER BY id`
  );
  return res.rows;
}

/** How many intent rows the quarantine holds; see {@link readQuarantinedIntents}. */
export async function countQuarantinedIntents(
  engine: Pick<PgliteEngine, 'query'>
): Promise<number> {
  if (!(await tableExists(engine, QUARANTINE_TABLE))) return 0;
  const res = await engine.query<{ n: number }>(
    `SELECT count(*)::integer AS n FROM ${QUARANTINE_TABLE}`
  );
  return res.rows[0]?.n ?? 0;
}

/** Empty the quarantine, for a workspace revocation. A no-op when nothing was ever quarantined. */
export async function clearQuarantine(engine: Pick<PgliteEngine, 'query'>): Promise<void> {
  if (!(await tableExists(engine, QUARANTINE_TABLE))) return;
  await engine.query(`DELETE FROM ${QUARANTINE_TABLE}`);
}

/** Delete the quarantine entries whose {@link QuarantinedIntent.id} is in `ids`, once dismissed. */
export async function deleteQuarantinedIntents(
  engine: Pick<PgliteEngine, 'query'>,
  ids: ReadonlyArray<number>
): Promise<void> {
  if (!(await tableExists(engine, QUARANTINE_TABLE))) return;
  await engine.query(`DELETE FROM ${QUARANTINE_TABLE} WHERE id = ANY($1)`, [ids]);
}
