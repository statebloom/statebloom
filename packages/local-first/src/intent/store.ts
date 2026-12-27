// PGlite persistence for the intent log: the imperative shell around the pure machine. The
// optimistic mutation buffer survives reload by living in the library's `intents` table
// (`table.ts`). All writes are parameterized (no string interpolation of values); reads cross the
// parse boundary once via the kernel-owned `IntentRowSchema` Zod contract below, then become typed,
// branded Intent values the rest of the store trusts.

import * as z from 'zod/mini';
import { asEntityId, asIntentId, type IntentId, type WorkspaceId } from '@statebloom/core';
import type { Intent, IntentStatus } from '@statebloom/boundaries';
import type { PgliteEngine } from '../engine.js';
import { canonicalId } from '../id-key.js';
import { quoteIdent, type EntityTables } from '../schema-loader.js';
import type { IntentConflict, IntentReject } from './machine.js';
import { describeRowFailure, moveLogRowsToQuarantine, type QuarantineEntry } from './quarantine.js';

/**
 * The contract of a durable `intents` row. `change`/`conflict_snapshot` are `unknown`: their inner
 * shape is our own opaque jsonb overlay and is not re-validated here.
 */
// Ids are opaque non-empty strings. The id column of the entity's own table enforces the adopter's
// id scheme when the row is written, and the kernel never relies on UUID-ness.
const idSchema = z.string().check(z.minLength(1));
const IntentRowSchema = z.object({
  id: idSchema,
  entity_table: idSchema,
  entity_id: idSchema,
  workspace_id: idSchema,
  change: z.unknown(),
  expected_revision: z.int(),
  audit_label: z.string(),
  status: z.enum(['queued', 'pending', 'confirmed', 'rejected', 'superseded', 'abandoned']),
  server_revision: z.nullable(z.int()),
  conflict_snapshot: z.nullable(z.unknown()),
  ts: z.int(),
});

/**
 * A surfaced conflict's durable snapshot: the only conflict fields not already carried by
 * the rejected intent row (its `change`/`expected_revision`/`entity_id` are the rest). Persisted to
 * `intents.conflict_snapshot` so `log.conflicts` can be rebuilt on boot instead of vanishing.
 */
export interface ConflictServerRow {
  readonly revision: number;
  readonly value: unknown;
}

/** Write side of the intent log, used by the coordinator to write through every transition. */
export interface IntentPersistence<V extends object> {
  /**
   * Store a new intent. `superseded` names the stored, never-sent writes it replaces (see
   * `supersededBy` in machine.ts): their status becomes `superseded` in the same atomic write, so
   * an interruption or a failure leaves either the replaced writes or the new intent to send, and
   * never neither. A rejection means nothing was changed: the caller writes nothing to undo it. An
   * id with no stored row is skipped.
   */
  insert(intent: Intent<Partial<V>>, superseded?: ReadonlyArray<IntentId>): Promise<void>;
  remove(ids: ReadonlyArray<IntentId>): Promise<void>;
  /**
   * Persist a status transition. `conflict` is set only on the terminal conflict transition (the
   * intent becomes `rejected` and its authoritative snapshot must survive reload); every
   * other transition passes it undefined, which clears any prior snapshot. `rebased` is set only
   * with an ack that rebased queued writes to the same entity (see `rebasedIds` in machine.ts): their
   * `expected_revision` becomes `serverRevision` in the same atomic write as the ack, so a reload
   * never finds one without the other. `refused` is set only when the server refused a create: the
   * writes that waited for it (see `insertDependents` in machine.ts) become `rejected` in the same
   * atomic write, so no reload finds one that can be sent alone. An id with no stored row is
   * skipped. A rejection means nothing was changed.
   */
  update(
    id: IntentId,
    status: IntentStatus,
    serverRevision?: number,
    conflict?: ConflictServerRow,
    rebased?: ReadonlyArray<IntentId>,
    refused?: ReadonlyArray<IntentId>
  ): Promise<void>;
}

/**
 * Build the PGlite-backed {@link IntentPersistence} that writes through every intent transition to
 * the library's `intents` table (see file header): parameterized `insert`/`update`/`remove`, with
 * `insert`'s `superseded` argument marking the rows it replaces in the same statement, `update`'s
 * `conflict` argument persisting (or, when omitted, clearing) the row's `conflict_snapshot`
 * and its `rebased` and `refused` arguments writing those rows in the same statement.
 *
 * `entities` are those of the store's `ClientSchema`. An insert reads the entity id as the type of
 * its table's id column does, so an id that type refuses rejects, and `08` or an upper-case UUID is
 * stored as the column would print it.
 */
export function createPgliteIntentPersistence<V extends object>(
  engine: PgliteEngine,
  workspaceId: WorkspaceId,
  entities: EntityTables
): IntentPersistence<V> {
  return {
    async insert(intent, superseded = []) {
      const { entityTable } = intent;
      const idColumn = Object.hasOwn(entities, entityTable) ? entities[entityTable] : undefined;
      if (idColumn === undefined) throw unknownTable(entityTable);
      // A freshly appended intent is never conflicted, so conflict_snapshot starts null.
      // `workspace_id` comes from the persistence's own construction, never from the intent: the
      // store owns exactly one workspace for its whole lifetime, so stamping here means no intent
      // builder can leave the column out.
      //
      // `COALESCE` with an empty read of the id column gives `$2` that column's type.
      const insert = `INSERT INTO intents
           (id, entity_id, workspace_id, change, expected_revision, audit_label, status, server_revision, ts, entity_table)
         VALUES ($1, COALESCE($2, (SELECT ${quoteIdent(idColumn)} FROM ${quoteIdent(entityTable)} LIMIT 0))::text,
           $3, $4::jsonb, $5, $6, $7, $8, $9, $10)`;
      const params = [
        intent.id,
        intent.entityId,
        canonicalId(workspaceId),
        JSON.stringify(intent.change),
        intent.expectedRevision,
        intent.auditLabel,
        intent.status,
        intent.serverRevision ?? null,
        intent.ts,
        entityTable,
      ];
      if (superseded.length === 0) {
        await engine.query(insert, params);
        return;
      }
      // One statement, so the replaced writes stay stored until the replacement is.
      await engine.query(
        `WITH replaced AS (UPDATE intents SET status = 'superseded' WHERE id = ANY($11)) ${insert}`,
        [...params, superseded]
      );
    },
    async update(id, status, serverRevision, conflict, rebased = [], refused = []) {
      const params: unknown[] = [
        id,
        status,
        serverRevision ?? null,
        conflict ? JSON.stringify(conflict) : null,
      ];
      const settle =
        'UPDATE intents SET status = $2, server_revision = $3, conflict_snapshot = $4::jsonb WHERE id = $1';
      // One statement, so the answer and what it does to other writes commit together or not at all.
      const effects: string[] = [];
      if (rebased.length > 0) {
        params.push(rebased);
        effects.push(
          `rebased AS (UPDATE intents SET expected_revision = $3 WHERE id = ANY($${params.length}))`
        );
      }
      if (refused.length > 0) {
        params.push(refused);
        effects.push(
          `refused AS (UPDATE intents SET status = 'rejected' WHERE id = ANY($${params.length}))`
        );
      }
      await engine.query(
        effects.length === 0 ? settle : `WITH ${effects.join(', ')} ${settle}`,
        params
      );
    },
    async remove(ids) {
      if (ids.length === 0) return;
      await engine.query('DELETE FROM intents WHERE id = ANY($1)', [ids]);
    },
  };
}

/** The refusal of a write to a table the schema's `entities` do not name. */
export function unknownTable(table: string): Error {
  return new Error(
    `intent names the table "${table}", which the schema's entities do not: name the entity's own ` +
      'table, or add it to `entities`'
  );
}

/**
 * Map one durable `intents` row to a branded, camelCase Intent. The row crosses the parse
 * boundary once (kernel-owned Zod contract) here; jsonb `change` is an opaque partial overlay we do
 * not re-validate. `serverRevision` is omitted entirely (not set to `undefined`) when the column is
 * null, matching this project's `exactOptionalPropertyTypes`. Shared by `loadIntents` below.
 */
export function intentFromRow<V extends object>(raw: Record<string, unknown>): Intent<Partial<V>> {
  const row = IntentRowSchema.parse(raw);
  const intent: Intent<Partial<V>> = {
    id: asIntentId(row.id),
    entityTable: row.entity_table,
    entityId: asEntityId(row.entity_id),
    change: (row.change ?? {}) as Partial<V>,
    expectedRevision: row.expected_revision,
    auditLabel: row.audit_label,
    status: row.status,
    ts: row.ts,
    ...(row.server_revision === null ? {} : { serverRevision: row.server_revision }),
  };
  return intent;
}

/**
 * Map one durable `intents` row (already known `rejected` with a non-null `conflict_snapshot`) to an
 * IntentConflict. `change`/`expected_revision`/`entity_id` come off the intent row
 * itself; the authoritative `{ revision, value }` comes from `conflict_snapshot`, which is our own
 * opaque write (like `change`). Zod validates the row's outer shape but does not re-validate the
 * snapshot's inner shape, so a malformed snapshot is trusted without further checks. Shared by
 * `loadConflicts` below.
 */
export function conflictFromRow<V extends object>(raw: Record<string, unknown>): IntentConflict<V> {
  const row = IntentRowSchema.parse(raw);
  const snapshot = (row.conflict_snapshot ?? {}) as ConflictServerRow;
  const conflict: IntentConflict<V> = {
    intentId: asIntentId(row.id),
    entityTable: row.entity_table,
    entityId: asEntityId(row.entity_id),
    change: (row.change ?? {}) as Partial<V>,
    expectedRevision: row.expected_revision,
    serverRevision: snapshot.revision,
    serverValue: snapshot.value as V,
  };
  return conflict;
}

/**
 * Map one durable `intents` row (already known `rejected` with a NULL `conflict_snapshot`) to an
 * IntentReject. Unlike `conflictFromRow`, there is no snapshot to read: the naming fields
 * (`entity_id`/`change`/`audit_label`) come straight off the intent row. Shared by `loadRejects`.
 */
export function rejectFromRow<V extends object>(raw: Record<string, unknown>): IntentReject<V> {
  const row = IntentRowSchema.parse(raw);
  const reject: IntentReject<V> = {
    intentId: asIntentId(row.id),
    entityTable: row.entity_table,
    entityId: asEntityId(row.entity_id),
    change: (row.change ?? {}) as Partial<V>,
    auditLabel: row.audit_label,
  };
  return reject;
}

/**
 * Log order for every rehydrating read: `ts` ascending, a create (`expected_revision = 0`) ahead of
 * any other write sharing its `ts`, then `id` so the order is total. A bare SELECT returns heap
 * order, and every status UPDATE moves a row in the heap, so after a reload an edit could sit
 * before the create it depends on, and `awaitsInsert`, the stranded-write rule and flush submit
 * order (all of which read position in the log) would send the edit first. `ts` is a millisecond
 * clock reading, so a create and its edit can tie; the tiebreak keeps the create first. No sequence
 * column exists, so two same-`ts` non-create rows are ordered deterministically by `id` without
 * preserving emit order. `createIntent` keeps `ts` strictly increasing per log, so rows it writes never tie and
 * replay in emit order; the tiebreaks cover rows persisted with tied timestamps. The SQL overlay
 * (`entity-overlay.ts`) folds in this same order.
 */
const LOG_ORDER = 'ORDER BY ts, (expected_revision = 0) DESC, id';

/** A load's parsed rows and how many rows it moved to the quarantine. */
interface Loaded<T> {
  readonly parsed: ReadonlyArray<T>;
  readonly quarantined: number;
}

/**
 * Map the rows a load read and move the ones that fail the parse boundary from `intents` to the
 * quarantine (`quarantine.ts`), in one transaction, so the overlay stops showing a write that can
 * never be sent, and one malformed row does not make every other intent unreachable. Every load
 * selects `id`, the key the move deletes by. A row is checked against the row contract only when
 * `map` threw, and an error `map` threw for a row that passes the contract is thrown on.
 */
async function mapAndQuarantine<T>(
  engine: PgliteEngine,
  rows: ReadonlyArray<Record<string, unknown>>,
  map: (raw: Record<string, unknown>) => T
): Promise<Loaded<T>> {
  const parsed: Array<T> = [];
  const unparseable: Array<QuarantineEntry> = [];
  for (const raw of rows) {
    try {
      parsed.push(map(raw));
    } catch (error) {
      const check = IntentRowSchema.safeParse(raw);
      if (check.success) throw error;
      unparseable.push({ key: raw['id'], reason: describeRowFailure(check.error) });
    }
  }
  if (unparseable.length > 0) await moveLogRowsToQuarantine(engine, unparseable);
  return { parsed, quarantined: unparseable.length };
}

/**
 * Rehydrate the persisted intent log on boot, in log order: `ts`, a create first within a `ts` tie,
 * then `id`; never heap order. Rows cross the parse boundary once (kernel-owned Zod
 * contract) and are mapped to branded, camelCase Intent values via `intentFromRow`. The caller
 * supplies the change type `V`; jsonb `change` is an opaque partial overlay we do not re-validate here.
 *
 * Scoped to `workspaceId`, as are `loadConflicts`/`loadRejects`. In the ordinary case every row
 * already belongs to it, but this `WHERE` guarantees a row that outlived an eviction cannot
 * rehydrate into another workspace's session.
 *
 * A `superseded` or `abandoned` row is not read: it is a write that will never be sent and no
 * longer overlays anything, so the coordinator would only collect it again (see `collectGarbage`).
 *
 * A row that fails the parse boundary (for example one whose `status` is not one of the six this
 * version knows) is moved from `intents` to the quarantine in one transaction, as are those of
 * `loadConflicts` and `loadRejects`; see `readQuarantinedIntents`.
 */
export async function loadIntents<V extends object>(
  engine: PgliteEngine,
  workspaceId: WorkspaceId
): Promise<ReadonlyArray<Intent<Partial<V>>>> {
  return (await loadIntentRows<V>(engine, workspaceId)).parsed;
}

async function loadIntentRows<V extends object>(
  engine: PgliteEngine,
  workspaceId: WorkspaceId
): Promise<Loaded<Intent<Partial<V>>>> {
  const res = await engine.query<Record<string, unknown>>(
    `SELECT ${ROW_COLUMNS} FROM intents WHERE workspace_id = $1 AND status NOT IN (${RECLAIMED_STATUSES}) ${LOG_ORDER}`,
    [canonicalId(workspaceId)]
  );
  return mapAndQuarantine(engine, res.rows, (raw) => intentFromRow<V>(raw));
}

/** Every column {@link IntentRowSchema} requires; a load that leaves one out fails to parse. */
const ROW_COLUMNS = Object.keys(IntentRowSchema.shape).join(', ');

/**
 * The statuses of a row that is never sent and never overlays: a write a later write replaced, or a
 * cancelled one. `rehydrateLog` deletes these rows and `loadIntents` does not read them.
 */
const RECLAIMED_STATUSES = "'superseded', 'abandoned'";

/**
 * Rehydrate the surfaced conflicts on boot. A conflict is 1:1 with its (rejected) intent, so
 * it is reconstructed from the same row via `conflictFromRow`. Only rows that are still `rejected`
 * with a non-null snapshot are surfaced: a resolved conflict deletes its row (so it never
 * reappears), and a plain reject carries no snapshot. Ordered like `loadIntents`.
 */
export async function loadConflicts<V extends object>(
  engine: PgliteEngine,
  workspaceId: WorkspaceId
): Promise<ReadonlyArray<IntentConflict<V>>> {
  return (await loadConflictRows<V>(engine, workspaceId)).parsed;
}

async function loadConflictRows<V extends object>(
  engine: PgliteEngine,
  workspaceId: WorkspaceId
): Promise<Loaded<IntentConflict<V>>> {
  const res = await engine.query<Record<string, unknown>>(
    `SELECT ${ROW_COLUMNS} FROM intents WHERE workspace_id = $1 AND status = 'rejected' AND conflict_snapshot IS NOT NULL ${LOG_ORDER}`,
    [canonicalId(workspaceId)]
  );
  return mapAndQuarantine(engine, res.rows, (raw) => conflictFromRow<V>(raw));
}

/**
 * Rehydrate the surfaced plain rejects on boot. A plain reject is a `rejected` intent with a
 * NULL `conflict_snapshot`, the complement of `loadConflicts` (which loads the `rejected` rows that
 * do carry a snapshot). An acknowledged reject deletes its row (so it never reappears). The row is
 * mapped via `rejectFromRow`; `audit_label` is included in the SELECT so the notice can name the write.
 * Ordered like `loadIntents`.
 */
export async function loadRejects<V extends object>(
  engine: PgliteEngine,
  workspaceId: WorkspaceId
): Promise<ReadonlyArray<IntentReject<V>>> {
  return (await loadRejectRows<V>(engine, workspaceId)).parsed;
}

async function loadRejectRows<V extends object>(
  engine: PgliteEngine,
  workspaceId: WorkspaceId
): Promise<Loaded<IntentReject<V>>> {
  const res = await engine.query<Record<string, unknown>>(
    `SELECT ${ROW_COLUMNS} FROM intents WHERE workspace_id = $1 AND status = 'rejected' AND conflict_snapshot IS NULL ${LOG_ORDER}`,
    [canonicalId(workspaceId)]
  );
  return mapAndQuarantine(engine, res.rows, (raw) => rejectFromRow<V>(raw));
}

/** The durable log `rehydrateLog` read, and how many unparseable rows it quarantined. */
export interface RehydratedLog<V extends object> {
  readonly conflicts: ReadonlyArray<IntentConflict<V>>;
  readonly intents: ReadonlyArray<Intent<Partial<V>>>;
  readonly quarantined: number;
  readonly rejects: ReadonlyArray<IntentReject<V>>;
}

/**
 * Delete the workspace's `superseded` and `abandoned` rows, then `loadIntents`, `loadConflicts` and
 * `loadRejects` in that order, with the number of rows the three moved to the quarantine.
 * `loadIntents` reads every other row of the workspace first, so the later two find no unparseable
 * row left. What `bootCoordinator` rehydrates from.
 */
export async function rehydrateLog<V extends object>(
  engine: PgliteEngine,
  workspaceId: WorkspaceId
): Promise<RehydratedLog<V>> {
  await engine.query(
    `DELETE FROM intents WHERE workspace_id = $1 AND status IN (${RECLAIMED_STATUSES})`,
    [canonicalId(workspaceId)]
  );
  const intents = await loadIntentRows<V>(engine, workspaceId);
  const conflicts = await loadConflictRows<V>(engine, workspaceId);
  const rejects = await loadRejectRows<V>(engine, workspaceId);
  return {
    intents: intents.parsed,
    conflicts: conflicts.parsed,
    rejects: rejects.parsed,
    quarantined: intents.quarantined + conflicts.quarantined + rejects.quarantined,
  };
}
