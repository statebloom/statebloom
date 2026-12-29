// Snapshot-query factory. `createEngineSource` answers a one-shot `query` for a given
// `ProjectionDefinition` against the PGlite engine.
//
// It is not a live `ProjectionSource`. A `ProjectionSource.subscribe` is contracted to deliver live
// changes, but the factory only computes the current result once, with no change feed behind it
// (the production worker dispatch diffs successive `query` results itself and never uses it). It
// returns `ProjectionQuery`, a snapshot-only contract with no `subscribe`, so the compiler rejects
// using one where a live `ProjectionSource` is required (Liskov substitution).
import type { ProjectionResult } from '@statebloom/boundaries';
import type { PgliteEngine } from '../engine.js';
import type { ProjectionDefinition } from './registry.js';

/**
 * A one-shot, snapshot-only projection read. A strict subset of `ProjectionSource`: it has `query`
 * (and the optional `setWindow`) but no `subscribe`, so it is not structurally assignable to the
 * live `ProjectionSource` contract. A live `ProjectionSource` is assignable to this (it is a
 * superset), so any live source can be passed where only a snapshot query is needed (e.g. the
 * equivalence oracle).
 */
export interface ProjectionQuery<Params, Row> {
  query(params: Params): Promise<ProjectionResult<Row>>;
  setWindow?(start: number, end: number): void;
}

/** Desktop engine: runs the definition's compiled Kysely query over PGlite (snapshot only). */
export function createEngineSource<Params, Row>(
  engine: PgliteEngine,
  definition: ProjectionDefinition<Params, Row>
): ProjectionQuery<Params, Row> {
  return {
    query: (params) => definition.query(engine, params),
  };
}
