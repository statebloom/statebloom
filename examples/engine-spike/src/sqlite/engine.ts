// `PgliteEngine` over SQLite WASM, in memory. SQLite answers at once, so the queue below is all that makes
// calls wait for a transaction, whose steps are awaited.
import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { PgliteEngine } from '@statebloom/store/worker';
import { canonicalId } from '@statebloom/store/internal';
import { instant } from '../codec';
import { checkSpelling } from '../guard';
import { like } from './guard';

let sqlite: Promise<Sqlite3Static> | undefined;

/** `strict`: with the prototype of guard.ts. */
export async function openSqlite({ strict = false } = {}): Promise<PgliteEngine> {
  sqlite ??= sqlite3InitModule();
  const sqlite3 = await sqlite;
  const db: Database = new sqlite3.oo1.DB(':memory:');
  const isNullish = (it: unknown) => it === null || it === undefined;
  // SQLite's own `lower` and `LIKE` fold ASCII alone.
  db.createFunction('lower', (_: number, it: unknown) =>
    isNullish(it) ? null : String(it).toLowerCase()
  , { deterministic: true });
  db.createFunction('sb_uuid', (_: number, it: unknown) =>
    isNullish(it) ? null : canonicalId(String(it))
  , { deterministic: true });
  db.createFunction('sb_instant', (_: number, it: unknown) => instant(it), { deterministic: true });

  if (strict) {
    db.createFunction('like', (_: number, pattern: unknown, value: unknown) =>
      isNullish(pattern) || isNullish(value) ? null : Number(like(String(pattern), String(value)))
    , { deterministic: true });
  }

  async function exec(sql: string): Promise<void> {
    db.exec(sql);
  }

  async function query<Row>(
    sql: string,
    params: ReadonlyArray<unknown> = []
  ): Promise<{ rows: Row[] }> {
    const statement = db.prepare(sql);
    try {
      // By name: SQLite numbers `$2 … $1` in the order they appear, so an array would swap them.
      params.forEach((value, index) => {
        const name = `$${index + 1}`;
        const at = statement.getParamIndex(name) ?? 0;
        statement.bind(at > 0 ? at : index + 1, (value ?? null) as string);
      });
      const rows: Row[] = [];
      while (statement.step()) rows.push({ ...statement.get({}) } as Row);
      return { rows };
    } finally {
      statement.finalize();
    }
  }

  let tail: Promise<unknown> = Promise.resolve();
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const result = tail.then(run);
    tail = result.catch(() => {});
    return result;
  }

  return {
    close: () => inTurn(async () => db.close()),
    exec: (sql) => inTurn(() => exec(sql)),
    query: (sql, params) =>
      inTurn(() => {
        if (strict) params?.forEach(checkSpelling);
        return query(sql, params);
      }),
    transaction: (fn) =>
      inTurn(async () => {
        db.exec('BEGIN');
        try {
          const result = await fn({ exec, query });
          db.exec('COMMIT');
          return result;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      }),
  };
}
