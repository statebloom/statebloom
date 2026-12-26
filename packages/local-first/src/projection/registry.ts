// The projection-module convention. Every canonical projection is one module that exports a single
// definition co-locating its typed Params, the data source, and row identity for delta diffing.
// Modules register their definition here so engines and the delta transport resolve by name: one
// definition per concept, no duplicated joins or copied filters.
//
// A registered definition has one of two backing kinds: engine-backed (PGlite/Kysely or
// server-materialized rows), or coordinator/in-memory-backed, whose data source is a state handle
// supplied at reproject time (e.g. a write-path coordinator's conflict/intent log, data that lives
// in no durable table). Both register and resolve by name identically; a caller dispatches on
// `kind`, never on the name.
import type { ProjectionResult } from '@statebloom/boundaries';
import type { PgliteEngine } from '../engine.js';

export interface ProjectionDefinition<Params, Row> {
  /**
   * Backing-kind discriminant for `RegisteredProjection`. Absent (or `'engine'`) means
   * engine-backed, so an engine-backed definition may omit it.
   */
  readonly kind?: 'engine';
  /** Stable concept name, e.g. 'blocked', 'my-work'. Unique within a registry. */
  readonly name: string;
  /** Author once with Kysely, compile, execute over PGlite. */
  query(engine: PgliteEngine, params: Params): Promise<ProjectionResult<Row>>;
  /** Row identity for incremental delta diffing. */
  rowEq(a: Row, b: Row): boolean;
  /**
   * The store tables `query` reads. A store core may then re-run a subscription after a
   * sync only when the sync changed one of them. Absent means undeclared: a core
   * that filters re-runs the subscription after every sync, so it is never left stale.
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
  /** Pure map from the in-memory state handle to a projection window. */
  project(state: State): ProjectionResult<Row>;
  /** Row identity for incremental delta diffing. */
  rowEq(a: Row, b: Row): boolean;
  /**
   * The store tables whose sync changes `State`, as on `ProjectionDefinition`. Absent:
   * every sync re-runs the subscription.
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
