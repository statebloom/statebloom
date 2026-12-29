import { describe, expect, it } from 'vitest';
import { createQueryBuilder } from './client-db.js';

// A tiny, kernel-local DB shape for this test only. `createQueryBuilder<DB>()` is generic over the
// caller's table map and the kernel owns no concrete `ClientDB`, so this test supplies just the one
// table it queries, showing the builder type-checks without any application schema.
interface TestDB {
  tasks: {
    id: string;
    status: string;
    title: string;
    urgency: string | null;
    workspace_id: string;
  };
}

describe('client-db', () => {
  it('compiles a typed Kysely query to parameterized Postgres SQL', () => {
    const qb = createQueryBuilder<TestDB>();
    const compiled = qb
      .selectFrom('tasks')
      .select(['id', 'title', 'status', 'urgency'])
      .where('workspace_id', '=', 'ws-1')
      .orderBy('id')
      .limit(10)
      .offset(0)
      .compile();
    expect(compiled.sql).toContain('from "tasks"');
    expect(compiled.sql).toContain('where "workspace_id" = $1');
    // Kysely's PostgresQueryCompiler places limit and offset as positional parameters too
    expect(compiled.parameters[0]).toEqual('ws-1');
  });
});
