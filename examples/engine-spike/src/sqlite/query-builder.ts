// client-db.ts for SQLite.
import { DummyDriver, Kysely, SqliteAdapter, SqliteIntrospector, SqliteQueryCompiler } from 'kysely';

import { postgresRules } from './guard';

/** `strict`: with the prototype of guard.ts. */
export const createQueryBuilder = <DB>({ strict = false } = {}): Kysely<DB> =>
  new Kysely<DB>({
    plugins: strict ? [postgresRules] : [],
    dialect: {
      createAdapter: () => new SqliteAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new SqliteIntrospector(db),
      createQueryCompiler: () => new SqliteQueryCompiler(),
    },
  });
