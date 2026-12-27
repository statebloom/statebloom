import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openEngine } from './engine.js';

describe('PgliteEngine', () => {
  it('opens in-memory, execs DDL, and runs a parameterized query', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await engine.exec('CREATE TABLE t (id int PRIMARY KEY, n int);');
    await engine.exec('INSERT INTO t VALUES (1, 10), (2, 20);');
    const res = await engine.query<{ id: number; n: number }>(
      'SELECT id, n FROM t WHERE n >= $1 ORDER BY id',
      [15]
    );
    expect(res.rows).toEqual([{ id: 2, n: 20 }]);
    await engine.close();
  });

  it('transaction() commits every write on success', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await engine.exec('CREATE TABLE t (id int PRIMARY KEY, n int);');

    await engine.transaction(async (tx) => {
      await tx.query('INSERT INTO t VALUES ($1, $2);', [1, 10]);
      await tx.query('INSERT INTO t VALUES ($1, $2);', [2, 20]);
    });

    const res = await engine.query<{ id: number }>('SELECT id FROM t ORDER BY id');
    expect(res.rows.map((r) => r.id)).toEqual([1, 2]);
    await engine.close();
  });

  it('transaction() rolls back every write when the callback throws', async () => {
    const engine = await openEngine({ dataDir: 'memory://' });
    await engine.exec('CREATE TABLE t (id int PRIMARY KEY, n int);');

    await expect(
      engine.transaction(async (tx) => {
        await tx.query('INSERT INTO t VALUES ($1, $2);', [1, 10]);
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');

    const res = await engine.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM t');
    expect(Number(res.rows[0]?.n)).toBe(0);
    await engine.close();
  });
});

// PGlite's `syncToFs` is its one write to storage; `data-dir.browser.test.ts` shows what it keeps.
describe('PgliteEngine storage flushes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function counted() {
    const engine = await openEngine({ dataDir: 'memory://' });
    await engine.exec('CREATE TABLE t (id int PRIMARY KEY);');
    return { engine, flush: vi.spyOn(PGlite.prototype, 'syncToFs') };
  }

  it('flushes once after each commit, before the transaction resolves', async () => {
    const { engine, flush } = await counted();
    for (const id of [1, 2]) {
      flush.mockClear();
      let beforeCommit = 0;
      await engine.transaction(async (tx) => {
        await tx.exec(`INSERT INTO t VALUES (${id});`);
        await tx.query('SELECT 1');
        beforeCommit = flush.mock.calls.length;
      });
      expect(flush.mock.calls.length - beforeCommit).toBe(1);
    }
    await engine.close();
  });

  it('flushes a single query or exec once', async () => {
    const { engine, flush } = await counted();
    await engine.query('INSERT INTO t VALUES ($1);', [1]);
    expect(flush).toHaveBeenCalledTimes(1);
    await engine.exec('INSERT INTO t VALUES (2);');
    expect(flush).toHaveBeenCalledTimes(2);
    await engine.close();
  });

  it('rejects the transaction when the flush after its commit fails', async () => {
    const { engine, flush } = await counted();
    await expect(
      engine.transaction(async (tx) => {
        await tx.exec('INSERT INTO t VALUES (1);');
        flush.mockRejectedValueOnce(new Error('quota'));
      })
    ).rejects.toThrow('quota');
    await engine.close();
  });
});
