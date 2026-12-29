// A random sequence of syncs, writes, conflicts, refusals and revocations, made on every engine alike, and
// the comparison with PGlite after each step.
import { isDeepStrictEqual } from 'node:util';
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import type { RowChange, WireNewIntent } from '@statebloom/store';
import { type Params, PROJECTIONS, type ProjectionName } from '../projection-types';
import { Random } from './random';
import {
  bookmarkEdit,
  BOOKMARKS,
  changeByOthers,
  DAYS,
  editByOthers,
  FOLDERS,
  newBookmark,
  newNote,
  NOTES,
  SEARCHES,
  TABLE_NAMES,
  WORKSPACE,
  type TableName,
} from './server';
import { DrivenStore, type EngineVersion, type Rows } from './store';

/** What a run did, so that a sequence that tests nothing is seen. */
export type Tally = Record<
  | 'compared'
  | 'conflicts'
  | 'emits'
  | 'refusedBatches'
  | 'refusedEmits'
  | 'rejects'
  | 'revocations'
  | 'rows'
  | 'steps'
  | 'optimisticRows',
  number
>;
export const newTally = (): Tally => ({
  compared: 0,
  conflicts: 0,
  emits: 0,
  optimisticRows: 0,
  refusedBatches: 0,
  refusedEmits: 0,
  rejects: 0,
  revocations: 0,
  rows: 0,
  steps: 0,
});

export class Difference extends Error {
  constructor(
    readonly where: {
      engine: string;
      expected: unknown;
      found: unknown;
      seed: number;
      step: number;
      steps: ReadonlyArray<string>;
      what: string;
    }
  ) {
    super(
      `${where.engine} differs from PGlite in ${where.what}, seed ${where.seed}, step ${where.step} ` +
        `(${where.steps.slice(-6).join(' > ')})\n${firstDifference(where.expected, where.found)}`
    );
    this.name = 'Difference';
  }
}

function firstDifference(expected: unknown, found: unknown): string {
  if (!Array.isArray(expected) || !Array.isArray(found)) {
    return `PGlite: ${JSON.stringify(expected)}\nfound:  ${JSON.stringify(found)}`;
  }
  const at = expected.findIndex((row, index) => !isDeepStrictEqual(row, found[index]));
  const index = at < 0 ? expected.length : at;
  const show = (row: unknown) =>
    JSON.stringify(row, (_, value: unknown) => (value === undefined ? '(undefined)' : value));
  return (
    `${expected.length} rows and ${found.length}, first at ${index}\n` +
    `PGlite: ${show(expected[index])}\nfound:  ${show(found[index])}`
  );
}

const randomParams = (random: Random): Params => ({
  folderId: random.pick(FOLDERS),
  priority: 1 + random.int(3),
  search: random.pick(SEARCHES),
  until: random.pick(DAYS),
  workspaceId: WORKSPACE,
});

/** Settled: a store reads its due subscriptions after it has answered. */
async function until(isTrue: () => boolean): Promise<boolean> {
  for (let turn = 0; turn < 400; turn += 1) {
    if (isTrue()) return true;
    await new Promise((resolve) => setTimeout(resolve, turn < 50 ? 0 : 5));
  }
  return false;
}

export async function runSequence(
  versions: readonly [EngineVersion, ...EngineVersion[]],
  { seed, steps: length, tally }: { seed: number; steps: number; tally: Tally }
): Promise<void> {
  const random = new Random(seed);
  const params = randomParams(random);
  const stores = versions.map((it) => new DrivenStore(it));
  const [reference] = stores;
  if (reference === undefined) return;
  const steps: string[] = [];
  /** The revision of each row the feed delivered last, which a page makes its edits on. */
  const known = new Map<string, number>();
  let clock = 1000;
  let writes = 0;
  let last: { entityId: string; table: 'bookmarks' | 'notes' } | undefined;

  const differs = (engine: string, what: string, expected: unknown, found: unknown): never => {
    throw new Difference({ engine, expected, found, seed, step: steps.length, steps, what });
  };
  /** Runs `act` on every store. What it resolves has to be the same. */
  async function onEach<T>(what: string, act: (store: DrivenStore) => Promise<T>): Promise<T> {
    const expected = await act(reference as DrivenStore);
    for (const store of stores.slice(1)) {
      const found = await act(store);
      if (!isDeepStrictEqual(found, expected)) differs(store.version.name, what, expected, found);
    }
    return expected;
  }

  async function sync(table: TableName, changes: ReadonlyArray<RowChange>): Promise<void> {
    const failed = await onEach('the answer to a sync', async (store) => {
      const answer = await store.ask({ changes, kind: 'sync', table });
      return answer.kind === 'synced' ? (answer.error ?? null) : answer.kind;
    });
    if (failed !== null) {
      tally.refusedBatches += 1;
      return;
    }
    for (const change of changes) {
      if (change.op === 'reset') {
        for (const key of [...known.keys()]) if (key.startsWith(table)) known.delete(key);
      } else if (change.op === 'upsert') {
        const key = `${table} ${String(change.row['id'])}`;
        known.set(key, Math.max(known.get(key) ?? 0, Number(change.row['revision'])));
      } else if (change.op === 'delete') known.delete(`${table} ${String(change.key['id'])}`);
    }
  }

  async function snapshot(table: TableName): Promise<void> {
    const rows = stores.map((it) => it.server.snapshot(table))[0] ?? [];
    const upserts = rows.map((row): RowChange => ({ op: 'upsert', row }));
    const isSplit = random.chance(0.4);
    const half = isSplit ? Math.floor(upserts.length / 2) : upserts.length;
    const end: RowChange[] = [{ op: 'snapshot-end' }];
    await sync(table, [{ op: 'reset' }, ...upserts.slice(0, half), ...(isSplit ? [] : end)]);
    if (isSplit) await sync(table, [...upserts.slice(half), ...end]);
  }
  const snapshots = async (): Promise<void> => {
    for (const table of TABLE_NAMES) await snapshot(table);
  };

  async function deliver(count: number): Promise<void> {
    const taken = stores.map((it) => it.server.pending.splice(0, count))[0] ?? [];
    // A batch is of one table, so each run of changes of a table is one.
    for (let at = 0; at < taken.length; ) {
      const table = taken[at]?.table as TableName;
      let to = at;
      while (taken[to]?.table === table) to += 1;
      await sync(table, taken.slice(at, to).map((it) => it.change));
      at = to;
    }
  }

  async function write(): Promise<string> {
    // Often the row written last, so that writes queue behind each other and lose to a newer revision.
    const isAgain = last !== undefined && random.chance(0.4);
    const table = isAgain ? last!.table : random.chance(0.7) ? 'bookmarks' : 'notes';
    const picked = random.pick(table === 'bookmarks' ? BOOKMARKS : NOTES);
    const entityId = isAgain ? last!.entityId : picked;
    last = { entityId, table };
    const revision = known.get(`${table} ${entityId}`);
    const isDelete = random.chance(0.2);
    const edit = table === 'bookmarks' ? bookmarkEdit(random) : { body: random.pick(SEARCHES) };
    const create = table === 'bookmarks' ? newBookmark(random) : newNote(random);
    const op = revision === undefined ? 'create' : isDelete ? 'delete' : 'update';
    const change = { create, delete: {}, update: edit }[op];
    writes += 1;
    clock += random.int(3); // ties too: the coordinator orders them
    const spec: WireNewIntent = {
      auditLabel: `${table}.${op}`,
      // Now and then an edit of a row the feed has not delivered, as the page makes of its own create.
      change: op === 'create' && random.chance(0.25) ? edit : change,
      entityId: random.chance(0.1) ? entityId.toUpperCase() : entityId,
      entityTable: table,
      expectedRevision: revision ?? 0,
      id: `${String(seed).padStart(8, '0')}-0000-4000-8000-${String(writes).padStart(11, '0')}${'0123456789abcdef'[random.int(16)]}`,
      op,
      ts: clock,
    };
    const answer = await onEach('the answer to a write', (store) => store.emit(spec));
    tally.emits += 1;
    if (answer !== 'emitted') tally.refusedEmits += 1;
    return `${op} ${table} ${entityId.slice(0, 8)}`;
  }

  async function flush(): Promise<void> {
    await onEach('the answer to a flush', async (store) => (await store.ask({ kind: 'flush' })).kind);
    await new Promise((resolve) => setTimeout(resolve, 3)); // the delay of a write sent again is over
  }

  /** The user's choice for one listed write. */
  async function settle(): Promise<string> {
    const { conflicts, rejects } = await reference!.syncState();
    const conflict = conflicts[0];
    if (conflict !== undefined) {
      if (random.chance(0.5)) {
        writes += 1;
        clock += 1;
        await onEach('the answer to a write', (store) =>
          store.emit({
            auditLabel: 'conflict.overwrite',
            change: { ...(conflict.change as object) },
            entityId: conflict.entityId,
            entityTable: conflict.entityTable,
            expectedRevision: conflict.serverRevision,
            id: `${String(seed).padStart(8, '0')}-0000-4000-8000-${String(writes).padStart(11, '0')}0`,
            op: 'update',
            ts: clock,
          })
        );
      }
      const { intentId } = conflict;
      await onEach('a dismissal', async (it) => (await it.ask({ intentId, kind: 'resolveConflict' })).kind);
      return 'resolve a conflict';
    }
    const reject = rejects[0];
    if (reject === undefined) return 'nothing to settle';
    const kind = reject.reason === 'unanswered' ? 'discardUnanswered' : 'acknowledgeReject';
    const { intentId } = reject;
    await onEach('a dismissal', async (it) => (await it.ask({ intentId, kind })).kind);
    return kind;
  }

  async function step(): Promise<string> {
    const roll = random.next();
    if (roll < 0.2) {
      const changes = 1 + random.int(6);
      for (let at = 0; at < changes; at += 1) {
        const draw = random.int(2 ** 31);
        for (const { server } of stores) changeByOthers(server, new Random(draw));
      }
      return `${changes} changes by others`;
    }
    if (roll < 0.4) {
      const count = 1 + random.int(12);
      await deliver(count);
      return `deliver ${count}`;
    }
    if (roll < 0.68) {
      const did: string[] = [];
      for (let left = 1 + random.int(3); left > 0; left -= 1) did.push(await write());
      return did.join(' + ');
    }
    if (roll < 0.82) {
      const draw = random.int(2 ** 31);
      if (last !== undefined && random.chance(0.4)) {
        for (const { server } of stores) editByOthers(server, last.table, last.entityId, new Random(draw));
      }
      await flush();
      return 'flush';
    }
    if (roll < 0.89) return settle();
    if (roll < 0.91) {
      const late = reference!.server.replaced.filter((it) => known.has(`${it.table} ${it.row.id}`));
      if (late.length === 0) return 'no late row';
      for (let left = 3; left > 0; left -= 1) {
        const { row, table } = random.pick(late);
        await sync(table, [{ op: 'upsert', row }]);
      }
      return 'three late rows';
    }
    if (roll < 0.95) {
      const table = random.pick(TABLE_NAMES);
      await snapshot(table);
      return `snapshot of ${table}`;
    }
    if (roll < 0.98) {
      const folder = random.pick(FOLDERS);
      if (reference!.server.isRevoked(folder)) {
        for (const { server } of stores) server.grant(folder);
        await snapshots();
        return `grant ${folder.slice(0, 8)}`;
      }
      for (const { server } of stores) server.revoke(folder);
      tally.revocations += 1;
      await onEach('a revocation', async (store) => {
        const scope = { projectId: asProjectId(folder) };
        return (await store.ask({ kind: 'evict-project', scope })).kind;
      });
      return `revoke folder ${folder.slice(0, 8)}`;
    }
    tally.revocations += 1;
    await onEach('a revocation', async (store) => {
      const scope = { workspaceId: asWorkspaceId(WORKSPACE) };
      return (await store.ask({ kind: 'evict', scope })).kind;
    });
    known.clear();
    return 'revoke the workspace';
  }

  async function compare(): Promise<void> {
    const other = randomParams(random);
    const extra = random.pick(PROJECTIONS);
    const reads: ReadonlyArray<readonly [ProjectionName, Params]> = [
      ...PROJECTIONS.map((name) => [name, params] as const),
      [extra, other],
    ];
    for (const [name, asked] of reads) {
      const expected = await reference!.read(name, asked);
      tally.compared += 1;
      tally.rows += expected.length;
      const check = (store: DrivenStore, how: string, found: Rows | undefined): void => {
        if (found !== undefined && !isDeepStrictEqual(found, expected)) {
          differs(store.version.name, `${name} (${how})`, expected, found);
        }
      };
      for (const store of stores) {
        if (store !== reference) check(store, 'read once', await store.read(name, asked));
        check(store, 'a query made now', await store.fresh(name, asked));
        if (asked !== params) continue;
        const isLive = await until(() => isDeepStrictEqual(store.live(name), expected));
        if (!isLive) check(store, 'the open subscription', store.live(name));
      }
      if (name === 'window') {
        tally.optimisticRows += expected.filter((it) => 'optimistic' in it && it.optimistic).length;
      }
    }
    const state = await onEach('the state of the writes', (store) => store.syncState());
    for (const it of state.conflicts) seen.conflicts.add(it.intentId);
    for (const it of state.rejects) seen.rejects.add(it.intentId);
  }

  const seen = { conflicts: new Set<string>(), rejects: new Set<string>() };
  try {
    for (const store of stores) await store.open(params);
    for (let at = 0; at < 120; at += 1) {
      const draw = random.int(2 ** 31);
      for (const { server } of stores) changeByOthers(server, new Random(draw));
    }
    await snapshots();
    steps.push('first sync');
    await compare();
    let isRevoked = false;
    for (let at = 0; at < length; at += 1) {
      const did: string = isRevoked ? (await snapshots(), 'sync again') : await step();
      steps.push(did);
      tally.steps += 1;
      // The host of a revoked store syncs again, but a write or a change can come in first.
      isRevoked = did.startsWith('revoke') && random.chance(0.7);
      await compare();
    }
  } finally {
    tally.conflicts += seen.conflicts.size;
    tally.rejects += seen.rejects.size;
    for (const store of stores) await store.close();
  }
}
