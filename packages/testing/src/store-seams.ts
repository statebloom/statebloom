// The two seams between `@statebloom/store` and an application's server, by shape: what sends a write
// (`IntentSubmitPort`) and what delivers rows (`SyncSource`). This package does not depend on that one, so
// `packages/store/src/testing-helpers.type.test.ts` holds each type here to the one it stands for.

/** A write as a submit port gets it: the fields of `Intent` that say what it does. */
export interface SubmittedWrite<Change = unknown> {
  readonly auditLabel: string;
  readonly change: Change;
  readonly createdAt: number;
  readonly entityId: string; // parse-once-exempt: compared for equality only
  readonly entityTable: string;
  /** 0 for a `create`. */
  readonly expectedRevision: number;
  readonly id: string; // parse-once-exempt: compared for equality only
  readonly op: 'create' | 'delete' | 'update';
  readonly status: 'abandoned' | 'confirmed' | 'pending' | 'queued' | 'rejected' | 'superseded';
}

/** What a server says to a write: the `ServerResult` of `@statebloom/store`. */
export type SubmitAnswer<V = unknown> =
  | { readonly rebaseSiblings: boolean; readonly serverRevision: number; readonly type: 'ack' }
  | { readonly type: 'reject' }
  | { readonly currentRevision: number; readonly currentValue: V; readonly type: 'conflict' }
  | { readonly rateLimited?: true; readonly retryAfterMs: number; readonly type: 'retry' };

/** One change of a sync batch: the `RowChange` of `@statebloom/store`. */
export type SyncedChange =
  | { op: 'upsert'; row: Record<string, unknown> }
  | { key: Record<string, unknown>; op: 'delete' }
  | { op: 'reset' }
  | { op: 'snapshot-end' };

/** What a sync source writes into: the `SyncSink` of `@statebloom/store`, which a store handle is. */
export interface SyncTarget {
  applyChanges(table: string, changes: ReadonlyArray<SyncedChange>): Promise<void>;
}
