// Type-level check: the snapshot-only `ProjectionQuery` the source factories return is not
// assignable where a live `ProjectionSource` is required, while a live `ProjectionSource` is
// assignable to `ProjectionQuery` (it is a superset). `expectTypeOf` is a no-op at runtime; the
// package typecheck fails if either relation flips.
import { describe, expectTypeOf, it } from 'vitest';
import type { ProjectionSource } from '@statebloom/boundaries';
import type { ProjectionQuery } from './source.js';

interface Params {
  start: number;
}
interface Row {
  id: string;
}

describe('ProjectionQuery ⊄ ProjectionSource', () => {
  it('a snapshot-only query cannot stand in for a live source; a live source is a query', () => {
    expectTypeOf<ProjectionQuery<Params, Row>>().not.toExtend<ProjectionSource<Params, Row>>();
    expectTypeOf<ProjectionSource<Params, Row>>().toExtend<ProjectionQuery<Params, Row>>();
  });
});
