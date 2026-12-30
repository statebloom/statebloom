// @statebloom/boundaries: the boundary contracts between a StateBloom store, its projections
// and its writes. Types only. Nothing here imports an engine (PGlite, SQL, lit-html,
// the sync layer): these interfaces are the seams that keep every engine swappable and prevent
// internals from leaking upward.

import type { EntityId, IntentId } from '@statebloom/core';

// ── ProjectionSource (Store ↔ Projection) ──────────────────────
// The swappable engine seam. PGlite-local, server-materialized shape, native SQLite,
// or a hand-rolled index all implement this identically; the consumer cannot tell which.

/** A windowed slice of a query's result set, as returned by {@link ProjectionSource.query}. */
export interface ProjectionResult<Row> {
  /** Total rows in the result set (drives virtualization). */
  count: number;
  /** Requested window, in result order. */
  rows: ReadonlyArray<Row>;
  /** Offset of rows[0] within the full result set. */
  start: number;
}

/** Ends a subscription to a source of data, such as one registered via {@link ProjectionSource.subscribe}. */
export type Unsubscribe = () => void;

/** The swappable engine seam a store implements once and every renderer consumes identically. */
export interface ProjectionSource<Params, Row> {
  query(params: Params): Promise<ProjectionResult<Row>>;
  /** Request a new visible window; the source re-emits the correct slice. */
  setWindow?(start: number, end: number): void;
  /** Subscribe to live changes for `params`; returns the {@link Unsubscribe} to tear it down. */
  subscribe(params: Params, onChange: (delta: ProjectionDelta<Row>) => void): Unsubscribe;
  /**
   * Optional, for a source that already batches its deltas per animation frame: the same
   * subscription as {@link subscribe}, but each call carries one frame's deltas, in order, from
   * within that frame. A consumer that would otherwise wait a frame of its own to coalesce
   * (`bindProjection`) applies them in the frame they arrive instead.
   */
  subscribeFrames?(
    params: Params,
    onFrame: (deltas: ReadonlyArray<ProjectionDelta<Row>>) => void
  ): Unsubscribe;
}

// ── ProjectionDelta (worker ↔ main thread protocol) ────────────
// Engine-agnostic. The only thing crossing postMessage. Coalesced to one flush per
// animation frame (backpressure).

/** A fine-grained per-row change. `row: null` ⇒ the row at `pos` was removed. */
export interface RowPatch<Row> {
  pos: number;
  row: Row | null;
}

/** The one thing that crosses the worker/main-thread boundary; one coalesced flush per frame. */
export type ProjectionDelta<Row> =
  | { kind: 'reset'; result: ProjectionResult<Row> } // full window (init / large change)
  | { kind: 'window'; rows: ReadonlyArray<Row>; start: number } // window slice refreshed
  | { changes: ReadonlyArray<RowPatch<Row>>; count: number; kind: 'patch' } // per-row
  | { count: number; kind: 'count' }; // result-set size changed

/** main → worker request channel — the counterpart to {@link ProjectionDelta}. */
export type ProjectionRequest<Params> =
  | { kind: 'setParams'; params: Params }
  | { end: number; kind: 'setWindow'; start: number };

// ── Intent (Command/Projection ↔ Sync) and its lifecycle ───────

/** Lifecycle state of an {@link Intent}, from local creation through server confirmation or rejection. */
export type IntentStatus =
  | 'queued' // created locally, not yet submitted
  | 'pending' // submitted, awaiting server
  | 'confirmed' // server acked; overlays until base catches up, then GC'd
  | 'rejected' // server rejected or conflict
  | 'superseded' // replaced by a newer intent before submit
  | 'abandoned'; // user cancelled

/**
 * What an {@link Intent} does to the row of its entity: `create` makes it, `update` changes the fields its
 * `change` holds, `delete` removes it.
 */
export type IntentOp = 'create' | 'delete' | 'update';

/** An optimistic, auditable write — the unit that crosses the Projection ↔ Sync boundary. */
export interface Intent<Change> {
  /** Semantic label, e.g. 'task.status.blocked'. */
  auditLabel: string;
  /** The optimistic delta. Empty for a `delete`. */
  change: Change;
  createdAt: number;
  entityId: EntityId;
  /** The table that holds, or will hold, the entity's row, e.g. 'tasks'. */
  entityTable: string;
  /** Base revision it was computed against (causal). 0 for a `create`: there is no row yet. */
  expectedRevision: number;
  id: IntentId;
  op: IntentOp;
  /** Set on confirm; overlay until base.revision ≥ this. */
  serverRevision?: number;
  status: IntentStatus;
}
