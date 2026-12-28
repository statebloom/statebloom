import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openEngine, type PgliteEngine } from './engine.js';
import { Disk } from './test/disk.js';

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
    ).rejects.toMatchObject({ cause: new Error('quota'), name: 'StorageFlushError' });
    await engine.close();
  });
});

describe('PgliteEngine.read', () => {
  const flushed = async () => {
    const disk = new Disk();
    const engine = await disk.open();
    await engine.exec(`CREATE TABLE t (id int PRIMARY KEY); INSERT INTO t VALUES (1);
      CREATE SEQUENCE s;
      CREATE FUNCTION add_two() RETURNS void LANGUAGE sql AS 'INSERT INTO t VALUES (2)';`);
    let flushes = 0;
    disk.onFlush = async (write) => {
      flushes += 1;
      await write();
    };
    return { engine, flushes: () => flushes };
  };

  it('answers without a flush, also when the statement fails', async () => {
    const { engine, flushes } = await flushed();
    expect(await engine.read('SELECT id FROM t WHERE id = $1', [1])).toEqual({ rows: [{ id: 1 }] });
    await expect(engine.read('SELECT nothing FROM t')).rejects.toThrow('nothing');
    expect(flushes()).toBe(0);
    await engine.query('INSERT INTO t VALUES (3)');
    expect(flushes()).toBe(1);
    await engine.close();
  });

  it.each([
    'INSERT INTO t VALUES (2)',
    'UPDATE t SET id = 2 RETURNING id',
    'DELETE FROM t',
    'WITH added AS (INSERT INTO t VALUES (2) RETURNING id) SELECT id FROM added',
    'SELECT add_two()',
    "SELECT nextval('s')",
    'SELECT id FROM t FOR UPDATE',
    'CREATE TABLE u (id int)',
    'DROP TABLE t',
    'TRUNCATE t',
    "COPY t FROM '/dev/blob'",
    'DO $$ BEGIN SET TRANSACTION READ WRITE; INSERT INTO t VALUES (2); END $$',
    'DO $$ BEGIN COMMIT; INSERT INTO t VALUES (2); END $$',
    "SELECT set_config('transaction_read_only', 'off', true), add_two()",
    'COMMIT; INSERT INTO t VALUES (2)',
  ])('refuses to write: %s', async (sql) => {
    const { engine } = await flushed();
    await expect(engine.read(sql)).rejects.toThrow(
      /read-only transaction|read-write mode|transaction termination|multiple commands/
    );
    expect((await engine.query('SELECT id FROM t')).rows).toEqual([{ id: 1 }]);
    await engine.close();
  });

  it.each(['SET TRANSACTION READ WRITE', 'SET default_transaction_read_only = off', 'COMMIT'])(
    'stays read-only after: %s',
    async (sql) => {
      const { engine } = await flushed();
      await engine.read(sql).catch(() => {});
      await expect(engine.read('INSERT INTO t VALUES (2)')).rejects.toThrow('read-only');
      expect((await engine.query('SELECT id FROM t')).rows).toEqual([{ id: 1 }]);
      await engine.close();
    }
  );
});

// The engine commits in memory first, so a flush that fails leaves it ahead of its storage.
describe('PgliteEngine after a flush that failed', () => {
  const quota = new Error('QuotaExceededError');

  /** An engine whose next flushes the test fails, and what another engine finds on its disk. */
  async function onDisk() {
    const disk = new Disk();
    const engine = await disk.open();
    await engine.exec('CREATE TABLE t (id int PRIMARY KEY);');
    const failNext = (count: number) => {
      let left = count;
      disk.onFlush = async (write) => {
        if (left > 0) {
          left -= 1;
          throw quota;
        }
        await write();
      };
    };
    const ids = async (of: PgliteEngine) =>
      (await of.query<{ id: number }>('SELECT id FROM t ORDER BY id')).rows.map((row) => row.id);
    const stored = async () => {
      const next = await new Disk(disk.files).open();
      const found = await ids(next);
      await next.close();
      return found;
    };
    return { disk, engine, failNext, ids: () => ids(engine), stored };
  }

  it('drops what was not stored, before the calls already waiting run', async () => {
    const { engine, failNext, ids, stored } = await onDisk();
    failNext(1);
    const lost = engine.query('INSERT INTO t VALUES (1)');
    const read = ids();
    const again = engine.query('INSERT INTO t VALUES (1)');

    await expect(lost).rejects.toMatchObject({ cause: quota, name: 'StorageFlushError' });
    expect(await read).toEqual([]);
    await again;
    expect(await stored()).toEqual([1]);
    await engine.close();
  });

  it('gives a read behind it what is stored, and none while storage refuses the reopening', async () => {
    const { engine, failNext } = await onDisk();
    const read = async () =>
      (await engine.read<{ id: number }>('SELECT id FROM t')).rows.map((row) => row.id);
    await engine.query('INSERT INTO t VALUES (1)');
    failNext(1);
    const lost = engine.query('INSERT INTO t VALUES (2)');
    const behind = read();
    await expect(lost).rejects.toMatchObject({ name: 'StorageFlushError' });
    expect(await behind).toEqual([1]);

    failNext(Number.POSITIVE_INFINITY);
    await expect(engine.query('INSERT INTO t VALUES (2)')).rejects.toMatchObject({ cause: quota });
    await expect(read()).rejects.toMatchObject({ cause: quota, name: 'StorageFlushError' });
    failNext(0);
    expect(await read()).toEqual([1]);
    await engine.close();
  });

  it('leaves no transaction open when the flush before BEGIN fails', async () => {
    const { engine, failNext, stored } = await onDisk();
    failNext(1);
    let ran = false;
    await expect(
      engine.transaction(async () => {
        ran = true;
      })
    ).rejects.toMatchObject({ name: 'StorageFlushError' });
    expect(ran).toBe(false);

    await engine.query('INSERT INTO t VALUES (1)');
    await expect(
      engine.transaction(async (tx) => {
        await tx.query('INSERT INTO t VALUES (2)');
        throw new Error('rolled back');
      })
    ).rejects.toThrow('rolled back');
    expect(await stored()).toEqual([1]);
    await engine.close();
  });

  it('does not store a rejected commit when it closes', async () => {
    const { disk, engine, stored } = await onDisk();
    let flushes = 0;
    disk.onFlush = async (write) => {
      flushes += 1;
      if (flushes === 2) throw quota; // the one after COMMIT; the first is before BEGIN
      await write();
    };
    await expect(
      engine.transaction((tx) => tx.exec('INSERT INTO t VALUES (1);'))
    ).rejects.toMatchObject({ name: 'StorageFlushError' });
    await engine.close();
    expect(await stored()).toEqual([]);
  });

  it('rejects every call while storage fails, and serves again once it does not', async () => {
    const { engine, failNext, ids, stored } = await onDisk();
    await engine.query('INSERT INTO t VALUES (1)');
    failNext(Number.POSITIVE_INFINITY);
    for (const call of [
      () => engine.query('INSERT INTO t VALUES (2)'),
      () => engine.exec('INSERT INTO t VALUES (2);'),
      () => engine.transaction((tx) => tx.exec('INSERT INTO t VALUES (2);')),
      ids,
    ]) {
      await expect(call()).rejects.toMatchObject({ cause: quota, name: 'StorageFlushError' });
    }
    expect(await stored()).toEqual([1]);

    failNext(0);
    expect(await ids()).toEqual([1]);
    await engine.close();
    await expect(ids()).rejects.toThrow();
  });
});
