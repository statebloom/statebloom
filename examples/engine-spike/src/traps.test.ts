import { isDeepStrictEqual } from 'node:util';
import { createLiveQueryCollection, type Collection } from '@tanstack/db';
import type { RowChange } from '@statebloom/store';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { columnTypes } from './codec';
import { PGLITE, SQLITE, TANSTACK } from './engines';
import { report } from './harness/report';
import { FOLDERS, WORKSPACE } from './harness/server';
import { DrivenStore, type Rows } from './harness/store';
import { SCHEMA } from './schema';
import { openSqlite } from './sqlite/engine';
import { postgresRules } from './sqlite/guard';
import { QUERIES as SQLITE_QUERIES } from './sqlite/projections';
import { createQueryBuilder } from './sqlite/query-builder';
import { rowsOf, type Row, type TanStackEngine } from './tanstack/engine';
import { guarded } from './tanstack/guard';
import { QUERIES, tablesOf } from './tanstack/projections';
import { type Outcome, TRAP_ROWS, type Trap, type TrapDb, TRAPS } from './traps';

const PARAMS = {
  folderId: FOLDERS[0] ?? '',
  priority: 1,
  search: '',
  until: '2026-01-01',
  workspaceId: WORKSPACE,
};
const types = columnTypes(SCHEMA);
const pglite = new DrivenStore(PGLITE);
const sqlite = new DrivenStore(SQLITE);
const strict = new DrivenStore({ ...SQLITE, openEngine: () => openSqlite({ strict: true }) });
const tanstack = new DrivenStore(TANSTACK);
const stores = [pglite, sqlite, strict, tanstack];

beforeAll(async () => {
  for (const store of stores) {
    await store.open(PARAMS);
    for (const [table, rows] of Object.entries(TRAP_ROWS)) {
      const changes = rows.map((row): RowChange => ({ op: 'upsert', row }));
      expect(await store.ask({ changes, kind: 'sync', table })).toMatchObject({ kind: 'synced' });
    }
  }
});
afterAll(() => Promise.all(stores.map((it) => it.close())));

async function outcome(expected: Rows | undefined, run: () => Promise<Rows>): Promise<Outcome> {
  try {
    const rows = await run();
    return isDeepStrictEqual(rows.map((it) => ({ ...it })), expected) ? 'same' : 'differs';
  } catch {
    return 'error';
  }
}

async function inTanStack(trap: Trap, isGuarded: boolean): Promise<Rows> {
  const engine = tanstack.engine as unknown as TanStackEngine;
  const build = (q: never) => trap.tanstack?.(q, tablesOf(engine));
  const query = isGuarded ? guarded(types, build as never) : build;
  const live = createLiveQueryCollection({
    query: query as never,
    startSync: true,
  }) as unknown as Collection<Row, string>;
  await live.preload();
  const rows = rowsOf(live);
  await live.cleanup();
  return rows;
}

describe('a query whose rows are not those of Postgres', () => {
  it.each(TRAPS)('$name', async (trap) => {
    const { expected, kysely, params = [], pg } = trap;
    const right = await pglite.engine.query<object>(pg, params).then(
      ({ rows }) => rows,
      () => undefined // Postgres refuses it, so any rows are wrong
    );
    const own = trap.sqlite ?? pg;
    const found = {
      sqlite: [
        await outcome(right, async () => (await sqlite.engine.query<object>(own, params)).rows),
        await outcome(right, async () => {
          const compiled = kysely?.(createQueryBuilder<TrapDb>({ strict: true })).compile();
          const { rows } = await strict.engine.query<object>(
            compiled?.sql ?? own,
            compiled?.parameters ?? params
          );
          return rows;
        }),
      ],
      ...(trap.tanstack && {
        tanstack: [
          await outcome(right, () => inTanStack(trap, false)),
          await outcome(right, () => inTanStack(trap, true)),
        ],
      }),
    };
    report(`trap | ${trap.name} | ${found.sqlite.join(', ')} | ${found.tanstack?.join(', ') ?? '-'}`);
    expect(found).toEqual(expected);
  });
});

describe('the prototypes of the guards take the right queries', () => {
  it.each(Object.entries(SQLITE_QUERIES))('SQLite: %s', (_, query) => {
    const { query: node, queryId } = query(PARAMS);
    expect(() => postgresRules.transformQuery({ node, queryId })).not.toThrow();
  });
  it.each(Object.entries(QUERIES))('TanStack DB: %s', async (_, build) => {
    const tables = tablesOf(tanstack.engine as unknown as TanStackEngine);
    const live = createLiveQueryCollection({
      query: guarded(types, (q) => build(q, tables, PARAMS)) as never,
    }) as unknown as Collection<Row, string>;
    await expect(live.preload()).resolves.toBeUndefined();
    await live.cleanup();
  });
});
