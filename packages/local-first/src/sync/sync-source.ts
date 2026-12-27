// The sync feed seam behind which sync adapters sit. Any implementation (a sync transport, a test
// fake, a native feed) satisfies this; the store cannot tell which. The docs site's Local-first data
// guide prints the code between the docgen-example markers.
import type { PgliteTransaction } from '../engine.js';

export type Unsubscribe = () => void;

/**
 * One change of a table in a sync batch, applied in batch order:
 *
 * - `upsert`: the server's row, inserted or replacing the stored one.
 * - `delete`: the row with `key` is gone from the server or from the synced scope.
 * - `reset`: the table is emptied, and the rows after it are a snapshot of the whole table. The
 *   snapshot may span several `applyChanges` batches.
 * - `snapshot-end`: the snapshot the last `reset` started is complete. Send it after the snapshot's
 *   last row, at the end of that row's batch or in a batch of its own, and before the changes made
 *   after the snapshot was taken. Send `reset` only once the server has fixed what the snapshot
 *   holds.
 *
 * With `snapshot-end`, `createSyncBackSink` collects a `confirmed` create (and the entity's other
 * `confirmed` intents) when the completed snapshot did not deliver its entity and the create was
 * confirmed before the `reset` arrived; a create confirmed while the snapshot arrives is kept, since
 * its row may come after the snapshot. A feed that never sends `snapshot-end` gets no such
 * collection: the overlay keeps showing a confirmed create the snapshot omitted until a `delete`
 * for it arrives. A `snapshot-end` with no `reset` before it since the sink was created (a reload
 * in the middle of a snapshot) collects nothing, and a second `reset` before the `snapshot-end`
 * starts the snapshot again.
 */
// docgen-example:start sync-source
export type RowChange =
  | { op: 'upsert'; row: Record<string, unknown> }
  | { key: Record<string, unknown>; op: 'delete' }
  | { op: 'reset' }
  | { op: 'snapshot-end' };

export interface SyncSink {
  /** Apply an authoritative batch of changes for a table into the store. */
  applyChanges(table: string, changes: ReadonlyArray<RowChange>): Promise<void>;
}

export interface SyncSource {
  /** Begin streaming changes for the granted scope into the sink. */
  start(sink: SyncSink): Promise<Unsubscribe>;
}
// docgen-example:end sync-source

/**
 * A `SyncSink` that writes each batch in one transaction and lets the caller write in it too.
 * `createSyncBackSink` stores a batch and what it does to the intent log together over one, which
 * `createBaseTableSink` is.
 */
export interface TransactionalSyncSink extends SyncSink {
  /**
   * `applyChanges`, with `also` run in the same transaction, for an empty batch too. What `also`
   * writes is stored together with the rows; when either throws, nothing is. Call `also` once. The
   * coordinator waits for this, so do not wait for a write of the coordinator in it.
   */
  applyChangesWith(
    table: string,
    changes: ReadonlyArray<RowChange>,
    also: (tx: Pick<PgliteTransaction, 'query'>) => Promise<void>
  ): Promise<void>;
}

export function isTransactional(sink: SyncSink): sink is TransactionalSyncSink {
  return 'applyChangesWith' in sink;
}
