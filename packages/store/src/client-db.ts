// Queries are authored with Kysely (typed against the client DB), then compiled to SQL and
// executed by PGlite. This honors "typed queries, not strings" while keeping PGlite as the
// only executor. The DummyDriver means the builder never opens a connection — it compiles
// only. The DB shape is a caller-supplied type parameter (`createQueryBuilder<DB>()`): the
// app-agnostic kernel carries no concrete table map, so the consumer names its own tables and
// row shapes.
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from 'kysely';

/**
 * A Kysely query builder for the queries of a projection. It compiles a query to SQL and parameters, for
 * `engine.query`, and runs none itself. `DB` names the tables a query reads besides the overlay's.
 */
export function createQueryBuilder<DB>(): Kysely<DB> {
  return new Kysely<DB>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
}
