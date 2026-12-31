// The projection-module convention. Every canonical projection is one module that exports a single
// definition co-locating its typed Params, the data source, and row identity for delta diffing.
// Modules register their definition here so engines and the delta transport resolve by name: one
// definition per concept, no duplicated joins or copied filters.
//
// A registered definition has one of two backing kinds: engine-backed (PGlite/Kysely or
// server-materialized rows), or coordinator/in-memory-backed, whose data source is a state handle
// supplied at reproject time (e.g. a write-path coordinator's conflict/intent log, data that lives
// in no table). Both register and resolve by name identically; a caller dispatches on
// `kind`, never on the name.
import type { ProjectionResult } from '@statebloom/boundaries';
import type { PgliteEngine } from '../engine.js';
import type { OptimisticRows } from './optimistic.js';

/** The rows a subscription asked for with `setWindow`: `start` is the first, `end` the one after the last. */
export interface ProjectionWindow {
  readonly end: number;
  readonly start: number;
}

export interface ProjectionDefinition<Params, Row> {
  /**
   * Backing-kind discriminant for `RegisteredProjection`. Absent (or `'engine'`) means
   * engine-backed, so an engine-backed definition may omit it.
   */
  readonly kind?: 'engine';
  /** Stable concept name, e.g. 'blocked', 'my-work'. Unique within a registry. */
  readonly name: string;
  /**
   * What the page does with its own writes until this worker answers, when the definition spreads the
   * `OptimisticProjection` the page gives `createOptimisticStore`. The worker does not call it.
   * `createStoreCore` checks at boot that its table takes writes and is one of `tables`, and that the page
   * declares no other: the page would otherwise never learn that the rows contain a write.
   */
  readonly optimistic?: OptimisticRows<Row>;
  /**
   * Author once with Kysely, compile, execute over PGlite. `window` is what the subscription last asked
   * for with `setWindow`, and absent until it did and for a one-shot read: the rows are then those the
   * `params` or the definition choose. A definition that takes no window ignores it.
   */
  query(
    engine: PgliteEngine,
    params: Params,
    window?: ProjectionWindow
  ): Promise<ProjectionResult<Row>>;
  /** Row identity for incremental delta diffing. */
  rowEq(a: Row, b: Row): boolean;
  /**
   * The store tables `query` reads, the base table of each overlay among them, and `statebloom_intents` only when
   * it reads that table itself. A store core then re-runs a subscription only after a change to one of
   * them. Absent means undeclared: the subscription is re-run after every change, so it is never left
   * stale. An empty list says that the rows depend on no table, so only a revocation re-runs the subscription.
   */
  readonly tables?: ReadonlyArray<string>;
}

/**
 * A projection whose data source is not SQL but an in-memory `State` handle supplied at reproject
 * time. `project` is a pure map from that state to a window; the registered definition never
 * captures a live handle (it receives one as an argument, as `query` receives its `engine`), so it
 * can be registered eagerly alongside the engine-backed ones before the state source exists at
 * runtime. The `State` type reuses the registry's `Params` slot ("the input this projection
 * reads"), so the registry API stays two-type-parameter and app-agnostic: the concrete
 * state/coordinator type lives in the consumer, never here.
 */
export interface CoordinatorProjectionDefinition<State, Row> {
  readonly kind: 'coordinator';
  /** Stable concept name, e.g. 'conflicts', 'queued-writes'. Unique within a registry. */
  readonly name: string;
  /**
   * Pure map from the in-memory state handle to all its rows. It is given no window, since the list is in
   * memory already, so `setWindow` does nothing on such a projection.
   */
  project(state: State): ProjectionResult<Row>;
  /** Row identity for incremental delta diffing. */
  rowEq(a: Row, b: Row): boolean;
  /**
   * The store tables whose rows or writes change `State`, as on `ProjectionDefinition`. Absent:
   * every change re-runs the subscription. Empty: only a revocation does.
   */
  readonly tables?: ReadonlyArray<string>;
}

/** Either backing kind, as stored by `register` and resolved by `get`. Dispatch on `.kind`. */
export type RegisteredProjection<Params, Row> =
  | ProjectionDefinition<Params, Row>
  | CoordinatorProjectionDefinition<Params, Row>;

export interface ProjectionRegistry {
  /** Look up by name; caller supplies the concrete Params/Row it expects at the seam. */
  get<Params, Row>(name: string): RegisteredProjection<Params, Row> | undefined;
  names(): ReadonlyArray<string>;
  register<Params, Row>(definition: RegisteredProjection<Params, Row>): void;
}

export function createProjectionRegistry(): ProjectionRegistry {
  // Heterogeneous by name. Stored type-erased; the typed seams (`register`/`get`) cast at the
  // lookup boundary so call sites stay fully typed and no `any` leaks into projection code.
  const definitions = new Map<string, RegisteredProjection<never, unknown>>();
  return {
    get<Params, Row>(name: string) {
      return definitions.get(name) as RegisteredProjection<Params, Row> | undefined;
    },
    names() {
      return [...definitions.keys()];
    },
    register<Params, Row>(definition: RegisteredProjection<Params, Row>) {
      if (definitions.has(definition.name)) {
        throw new Error(`Projection "${definition.name}" is already registered`);
      }
      definitions.set(
        definition.name,
        definition as unknown as RegisteredProjection<never, unknown>
      );
    },
  };
}
