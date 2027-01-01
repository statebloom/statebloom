// PGlite persistence for the intent log: the imperative shell around the pure machine. The SQL overlay
// reads the writes from the library's `statebloom_intents` table (`table.ts`). All writes are parameterized (no
// string interpolation of values).

import type { IntentId, WorkspaceId } from '@statebloom/core';
import type { Intent, IntentOp, IntentStatus } from '@statebloom/boundaries';
import type { PgliteEngine, PgliteTransaction } from '../engine.js';
import { canonicalId } from '../id-key.js';
import { entityIdColumn, type EntityTables } from '../schema-loader.js';
import { quoteIdent } from '../store-tables.js';

/**
 * The server's row of a surfaced conflict, kept in `statebloom_intents.conflict_snapshot`: a revocation reads from it
 * which project the conflict belongs to.
 */
export interface ConflictServerRow {
  readonly revision: number;
  readonly value: unknown;
}

/** What an update sets of a stored intent; a field left out keeps its value. */
export interface IntentUpdate {
  /** The server's row, with the `rejected` of a conflict. */
  readonly conflict?: ConflictServerRow;
  /** The revision an ack rebased the write onto (see `rebasedIds` in machine.ts). */
  readonly expectedRevision?: number;
  /** With `expectedRevision`: a create that was rebased is an `'update'`, since the row is there. */
  readonly op?: IntentOp;
  readonly serverRevision?: number;
  readonly status?: IntentStatus;
}

/** One change of the stored intents. An id with no stored row is skipped. */
export type IntentChange<V extends object> =
  | {
      /** The server's row, of a write stored as a conflict from the start: it was never sent. */
      readonly conflict?: ConflictServerRow;
      readonly intent: Intent<Partial<V>>;
      readonly op: 'insert';
    }
  | { readonly ids: ReadonlyArray<IntentId>; readonly op: 'remove' }
  | { readonly ids: ReadonlyArray<IntentId>; readonly op: 'update'; readonly set: IntentUpdate };

/** Write side of the intent log: the coordinator stores every step through it. */
export interface IntentPersistence<V extends object> {
  /**
   * Store `changes`, all of them or none: a rejection means nothing was changed. No two changes of a
   * list name the same intent.
   *
   * With `tx`, they are written in that transaction, which its owner commits: the coordinator stores
   * what a sync batch does to the intents with the batch's rows this way.
   */
  write(
    changes: ReadonlyArray<IntentChange<V>>,
    tx?: Pick<PgliteTransaction, 'query'>
  ): Promise<void>;
}

/**
 * `row` as JSON that `jsonb` takes. It refuses U+0000 and half a surrogate pair, which a JavaScript server
 * can send, and a conflict that cannot be stored would hold up every write behind it. A revocation reads the
 * ids alone, and the page gets the row from memory.
 */
function snapshotJson(row: ConflictServerRow): string {
  // The first alternative skips an escaped backslash, which may stand before the letters `u0000`.
  return JSON.stringify(row).replaceAll(/\\\\|\\u(?:0000|d[89a-f][0-9a-f]{2})/g, (it) =>
    it.length > 2 ? String.raw`\ufffd` : it
  );
}

/** The SQL of one change; `bind` adds a parameter and returns its placeholder. */
function changeStatement<V extends object>(
  change: IntentChange<V>,
  workspaceId: WorkspaceId,
  entities: EntityTables,
  bind: (value: unknown) => string
): string {
  switch (change.op) {
    case 'insert': {
      const { conflict, intent } = change;
      const { entityTable } = intent;
      const idColumn = entityIdColumn(entities, entityTable);
      if (idColumn === undefined) throw unknownTable(entityTable);
      // `workspace_id` comes from the persistence's own construction, never from the intent: the
      // store owns exactly one workspace for its whole lifetime, so stamping here means no intent
      // builder can leave the column out.
      //
      // `COALESCE` with an empty read of the id column gives the entity id that column's type.
      return `INSERT INTO statebloom_intents
           (id, entity_id, workspace_id, op, change, expected_revision, audit_label, status, server_revision, created_at, entity_table, conflict_snapshot)
         VALUES (${bind(intent.id)},
           COALESCE(${bind(intent.entityId)}, (SELECT ${quoteIdent(idColumn)} FROM ${quoteIdent(entityTable)} LIMIT 0))::text,
           ${bind(canonicalId(workspaceId))}, ${bind(intent.op)}, ${bind(JSON.stringify(intent.change))}::jsonb,
           ${bind(intent.expectedRevision)}, ${bind(intent.auditLabel)}, ${bind(intent.status)},
           ${bind(intent.serverRevision ?? null)}, ${bind(intent.createdAt)}, ${bind(entityTable)},
           ${bind(conflict === undefined ? null : snapshotJson(conflict))}::jsonb)`;
    }
    case 'update': {
      const { conflict, expectedRevision, op, serverRevision, status } = change.set;
      const assignments: string[] = [];
      if (status !== undefined) assignments.push(`status = ${bind(status)}`);
      if (serverRevision !== undefined) {
        assignments.push(`server_revision = ${bind(serverRevision)}`);
      }
      if (expectedRevision !== undefined) {
        assignments.push(`expected_revision = ${bind(expectedRevision)}`);
      }
      if (op !== undefined) assignments.push(`op = ${bind(op)}`);
      if (conflict !== undefined) {
        assignments.push(`conflict_snapshot = ${bind(snapshotJson(conflict))}::jsonb`);
      }
      return `UPDATE statebloom_intents SET ${assignments.join(', ')} WHERE id = ANY(${bind(change.ids)})`;
    }
    case 'remove':
      return `DELETE FROM statebloom_intents WHERE id = ANY(${bind(change.ids)})`;
  }
}

/**
 * Build the PGlite-backed {@link IntentPersistence} that writes through to the library's `statebloom_intents`
 * table (see file header): each list is one parameterized statement, so it is atomic without a
 * transaction of its own.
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
    async write(changes, tx) {
      if (changes.length === 0) return;
      const params: unknown[] = [];
      const bind = (value: unknown): string => `$${params.push(value)}`;
      const statements = changes.map((it) => changeStatement(it, workspaceId, entities, bind));
      const last = statements.pop();
      const others = statements.map((statement, index) => `change${index} AS (${statement})`);
      const sql = others.length === 0 ? `${last}` : `WITH ${others.join(', ')} ${last}`;
      await (tx ?? engine).query(sql, params);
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
