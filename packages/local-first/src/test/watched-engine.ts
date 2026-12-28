import type { PgliteEngine } from '../engine.js';

/** `engine` telling `at` before each of its statements, with its SQL, and after it, without. */
export function watched(engine: PgliteEngine, at: (sql?: string) => void): PgliteEngine {
  async function around<T>(run: () => Promise<T>, sql?: string): Promise<T> {
    at(sql);
    try {
      return await run();
    } finally {
      at();
    }
  }
  return {
    close: () => engine.close(),
    exec: (sql) => around(() => engine.exec(sql), sql),
    query: (sql, params) => around(() => engine.query(sql, params), sql),
    read: (sql, params) => around(() => engine.read(sql, params), sql),
    transaction: (fn) =>
      around(() =>
        engine.transaction((tx) =>
          fn({
            copyFrom: (target, data) => around(() => tx.copyFrom(target, data), `COPY ${target}`),
            exec: (sql) => around(() => tx.exec(sql), sql),
            query: (sql, params) => around(() => tx.query(sql, params), sql),
          })
        )
      ),
  };
}
