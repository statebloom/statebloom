import { describe, expect, it } from 'vitest';
import { openEngine } from './engine.js';

describe('PgliteEngine', () => {
  it('opens in-memory, execs DDL, and runs a parameterized query', async () => {
    const engine = await openEngine();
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
    const engine = await openEngine();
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
    const engine = await openEngine();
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

  it('runs calls in the order they were made, and closes after them', async () => {
    const engine = await openEngine();
    const created = engine.exec('CREATE TABLE t (id int PRIMARY KEY);');
    const inserted = engine.transaction(async (tx) => {
      await tx.exec('INSERT INTO t VALUES (1);');
    });
    const read = engine.query('SELECT id FROM t');
    const closed = engine.close();
    await Promise.all([created, inserted, closed]);
    expect((await read).rows).toEqual([{ id: 1 }]);
    await expect(engine.query('SELECT 1')).rejects.toThrow('closed');
  });
});
