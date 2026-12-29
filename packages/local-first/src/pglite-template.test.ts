// The per-file PGlite template (../test/pglite-template.setup.ts) must make engines cheaper to boot
// without letting one test's writes reach the next test's engine.
//
// The two `isolation` cases are order-dependent on purpose: the first writes a table and a row and
// leaves its engine open; the second boots a new engine and asserts neither exists. If the setup
// handed back a shared engine, or refreshed its template from a used one, the second case fails.
import { describe, expect, it } from 'vitest';
import { openEngine, type PgliteEngine } from './engine.js';

const opened: PgliteEngine[] = [];

describe('in-memory PGlite template', () => {
  it('isolation, part 1: a write lands in this test’s engine', async () => {
    const engine = await openEngine();
    opened.push(engine);
    await engine.exec(
      "CREATE TABLE isolation_probe (id text); INSERT INTO isolation_probe VALUES ('leak');"
    );
    const { rows } = await engine.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM isolation_probe'
    );
    expect(rows).toEqual([{ n: 1 }]);
  });

  it('isolation, part 2: the next test’s engine starts without that table or row', async () => {
    const engine = await openEngine();
    opened.push(engine);
    const { rows } = await engine.query<{ t: string | null }>(
      "SELECT to_regclass('isolation_probe')::text AS t"
    );
    expect(rows).toEqual([{ t: null }]);
    await Promise.all(opened.map((e) => e.close()));
  });
});
