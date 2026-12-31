// The sync feed seam behind which sync adapters sit. Any implementation (a sync transport, a test
// fake, a native feed) satisfies this; the store cannot tell which. The docs site's Data store
// guide prints the code between the docgen-example markers.
import type { Unsubscribe } from '@statebloom/boundaries';
import type { PgliteTransaction } from '../engine.js';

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
 * its row may come after the snapshot. While the entity has writes the server has not answered, they are all
 * kept until it has. The same goes for a `confirmed` delete, which shows nothing. A feed
 * that never sends `snapshot-end` gets no such collection: the overlay keeps showing a confirmed create the
 * snapshot omitted until a `delete` for it arrives. A `snapshot-end` with no `reset` before it since the
 * sink was created collects nothing, and a second `reset` before the `snapshot-end` starts the snapshot
 * again.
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
 * A `SyncSink` that can write a batch in one transaction and lets the caller write in it too.
 * `createSyncBackSink` stores a batch and what it does to the intent log together over one.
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

/**
 * One transaction of a batch that {@link ChunkedSyncSink.applyInChunks} splits. What it stores is what
 * the batch would leave if it ended there, or nothing a query sees.
 */
export interface SyncChunk {
  /**
   * The changes a query sees once this is stored: a part of the batch, in its order. Undefined for rows
   * written beside the table, which a later chunk puts in place.
   */
  readonly adopts: ReadonlyArray<RowChange> | undefined;
  /** Writes it in one transaction, with what `also` writes, as `applyChangesWith` does. */
  store(also?: (tx: Pick<PgliteTransaction, 'query'>) => Promise<void>): Promise<void>;
}

/**
 * A `TransactionalSyncSink` that splits a large batch into several transactions, so that other work on
 * the engine runs between them. `createBaseTableSink` is one, and `createSyncBackSink` over one is too.
 * It applies one batch at a time, in call order.
 */
export interface ChunkedSyncSink extends TransactionalSyncSink {
  /**
   * Resolves once the last chunk is stored. When a chunk fails this rejects, and the chunks before it
   * stay. `betweenChunks` is awaited before each chunk after the first: a store core passes the one
   * `StoreCore.handle` was given.
   */
  applyChanges(
    table: string,
    changes: ReadonlyArray<RowChange>,
    betweenChunks?: () => Promise<void>
  ): Promise<void>;
  /** `applyChanges`, with each chunk handed to `run`, which has to store it before it resolves. */
  applyInChunks(
    table: string,
    changes: ReadonlyArray<RowChange>,
    run: (chunk: SyncChunk) => Promise<void>,
    betweenChunks?: () => Promise<void>
  ): Promise<void>;
}

export function isChunked(sink: SyncSink): sink is ChunkedSyncSink {
  return 'applyInChunks' in sink;
}
