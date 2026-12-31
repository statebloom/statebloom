// Golden equivalence oracle. Two engines answer the same snapshot `query`; this checks that they
// produce identical `ProjectionResult` for every params in a matrix. Reusable across every canonical
// projection so the desktop (PGlite) and mobile (server-shape) engines can never silently diverge.
//
// The oracle only calls `.query()`, so it takes `ProjectionQuery` (the snapshot-only contract the
// source factories return), not the live `ProjectionSource`. A live source is also accepted, since
// it is a superset of `ProjectionQuery`.
import type { ProjectionResult } from '@statebloom/boundaries';
import type { ProjectionQuery } from './source.js';

/** One params value for which the desktop and shape engines produced different `ProjectionResult`s,
 * as returned by {@link findEquivalenceMismatches}. */
export interface EquivalenceMismatch<Params, Row> {
  desktop: ProjectionResult<Row>;
  params: Params;
  shape: ProjectionResult<Row>;
}

/**
 * Run `paramsMatrix` through both `desktop` and `shape` engines and diff each pair of results
 * (via `JSON.stringify` equality) so the two projection engines can never silently diverge; returns
 * every params value where they disagreed, each paired with both engines' actual result.
 */
export async function findEquivalenceMismatches<Params, Row>(
  desktop: ProjectionQuery<Params, Row>,
  shape: ProjectionQuery<Params, Row>,
  paramsMatrix: ReadonlyArray<Params>
): Promise<Array<EquivalenceMismatch<Params, Row>>> {
  const mismatches: Array<EquivalenceMismatch<Params, Row>> = [];
  for (const params of paramsMatrix) {
    const [desktopResult, shapeResult] = await Promise.all([
      desktop.query(params),
      shape.query(params),
    ]);
    if (JSON.stringify(desktopResult) !== JSON.stringify(shapeResult)) {
      mismatches.push({ params, desktop: desktopResult, shape: shapeResult });
    }
  }
  return mismatches;
}
