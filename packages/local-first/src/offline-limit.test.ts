// A store past its `offlineLimitMs`: what a page can still get out of it, in the tab that leads and in the
// one that follows, over the real store core, engine, multi-tab runtime and page handles. The clock is a
// fake one: `sleep` moves it without running a timer, as for a device that slept, and `idle` runs them.
import { asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreHandle, WorkerLike } from './client.js';
import { createQueryBuilder } from './client-db.js';
import { openEngine, type PgliteEngine } from './engine.js';
import { bootCoordinator } from './intent/bindings.js';
import type { SyncState, WritePathCoordinator } from './intent/coordinator.js';
import type { ServerResult } from './intent/machine.js';
import { createMultiTabRuntime } from './multitab/runtime.js';
import { createChannelBus, makeFakeLockManager } from './multitab/testing.js';
import { createOfflineLimit } from './offline-limit.js';
import { createOptimisticStore } from './optimistic-store.js';
import { optimisticEntity, type EntityOverlayDescriptor } from './projection/entity-overlay.js';
import type {
  CoordinatorProjectionDefinition,
  ProjectionDefinition,
} from './projection/registry.js';
import type { StoreEvent } from './protocol.js';
import { createStoreCore } from './store-core.js';
import { StoreLockedError } from './store-locked.js';
import { Disk, type Files } from './test/disk.js';
import { watched } from './test/watched-engine.js';

const MINUTE = 60_000;
const LIMIT = 60 * MINUTE;
const START = Date.UTC(2026, 0, 1);
const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const PROJECT = asProjectId('00000000-0000-4000-8000-0000000000a1');
const SCHEMA = {
  entities: { notes: 'id' },
  sql: `CREATE TABLE notes (
  id text PRIMARY KEY,
  workspace_id uuid NOT NULL,
  project_id uuid,
  title text NOT NULL,
  revision integer NOT NULL,
  deleted_at timestamptz
);
`,
  version: 1,
};
type Table = keyof typeof SCHEMA.entities;

interface Note {
  title: string;
}
interface Row {
  id: string;
  title: string;
}

const overlay: EntityOverlayDescriptor<never> = {
  baseTable: 'notes',
  passthroughTypes: {},
  scopeColumns: [
    { name: 'workspace_id', pgType: 'uuid' },
    { name: 'project_id', pgType: 'uuid' },
  ],
};
const rowEq = (a: Row, b: Row): boolean => a.id === b.id && a.title === b.title;
const noteRows = {
  name: 'notes',
  optimistic: {
    apply: (row: Row, { title = row.title }: Partial<Note>): Row => ({ ...row, title }),
    key: (row: Row) => row.id,
    table: 'notes',
  },
};
const notes: ProjectionDefinition<unknown, Row> = {
  ...noteRows,
  async query(engine, _params, window = { end: 100, start: 0 }) {
    const qb = createQueryBuilder<object>();
    const { parameters, sql } = qb
      .selectFrom(optimisticEntity(qb, overlay, ['title']).as('t'))
      .select(['t.id', 't.title'])
      .orderBy('t.id')
      .compile();
    const { rows } = await engine.query<Row>(sql, parameters);
    return {
      count: rows.length,
      rows: rows.slice(window.start, window.end),
      start: window.start,
    };
  },
  rowEq,
  tables: ['notes'],
};
const conflicts: CoordinatorProjectionDefinition<WritePathCoordinator<Note>, Row> = {
  kind: 'coordinator',
  name: 'conflicts',
  project(coordinator) {
    const rows = coordinator
      .listConflicts()
      .map((it) => ({ id: it.intentId as string, title: it.serverValue.title }));
    return { count: rows.length, rows, start: 0 };
  },
  rowEq,
  tables: ['notes'],
};
/** The writes a boot could not load. */
const quarantine: ProjectionDefinition<unknown, Row> = {
  name: 'quarantine',
  async query(engine) {
    const { rows } = await engine.query<Row>(
      `SELECT intent->>'id' AS id, intent::text AS title FROM statebloom_intent_quarantine`
    );
    return { count: rows.length, rows, start: 0 };
  },
  rowEq,
};

const note = (id: string, title: string) => ({
  op: 'upsert' as const,
  row: { id, project_id: PROJECT, revision: 1, title, workspace_id: WS },
});
const write = (id: string, title: string, entityId = '1') => ({
  auditLabel: 'note.edit',
  change: { title },
  entityId,
  entityTable: 'notes' as const,
  expectedRevision: 1,
  id,
  ts: 1,
});

const closing: Array<() => Promise<unknown>> = [];
beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals(); // last: a store takes its listeners off the page as it closes
});

const sleep = (ms: number): void => {
  vi.setSystemTime(Date.now() + ms);
};
const idle = (ms: number): void => {
  vi.advanceTimersByTime(ms);
};

interface BrowserOptions {
  engine?: PgliteEngine;
  offlineLimitMs?: number | undefined;
  onQuery?: () => Promise<void>;
}

/** One data directory, the server, and the tabs on it. */
async function browser(options: BrowserOptions = {}) {
  const inner = options.engine ?? (await openEngine({ dataDir: 'memory://' }));
  if (options.engine === undefined) closing.push(() => inner.close());
  /** How often a stamp was written: by a boot, then the record of the offline limit alone. */
  let records = 0;
  const engine = watched(inner, (sql) => {
    if (sql?.includes('statebloom_meta') && sql.includes('DO UPDATE SET value = EXCLUDED.value')) {
      records += 1;
    }
  });
  const bus = createChannelBus();
  const locks = makeFakeLockManager();
  const sent: string[] = [];
  const server = {
    /** Never answers, until told otherwise. */
    answer: (): Promise<ServerResult<Note>> => new Promise(() => {}),
  };

  async function tab(clientId: string) {
    const events: StoreEvent[] = [];
    const worker: WorkerLike = {
      onmessage: null,
      postMessage(message) {
        const data = structuredClone(message);
        queueMicrotask(() => runtime.handleTabRequest(data));
      },
      terminate() {},
    };
    const runtime = createMultiTabRuntime({
      channel: bus.open(),
      clientId,
      createCore: createStoreCore<Note, Table>({
        openEngine: async () => ({ ...engine, close: async () => {} }), // the next leader's too
        projections: [
          {
            ...notes,
            async query(...args) {
              const found = await notes.query(...args);
              await options.onQuery?.();
              return found;
            },
          },
          conflicts,
          quarantine,
        ],
        schema: SCHEMA,
        submit: () => ({
          submit(intent) {
            sent.push(intent.id);
            return server.answer();
          },
        }),
        tables: {
          notes: {
            columns: ['title'],
            overlay,
            project: { column: 'project_id' },
            workspace: 'workspace_id',
          },
        },
        ...('offlineLimitMs' in options
          ? options.offlineLimitMs !== undefined && { offlineLimitMs: options.offlineLimitMs }
          : { offlineLimitMs: LIMIT }),
      }),
      dataDir: 'memory://notes',
      emitToTab(event) {
        const data = structuredClone(event);
        events.push(data);
        queueMicrotask(() => worker.onmessage?.({ data }));
      },
      locks,
    });
    /** Frames run while the tab is visible. */
    const frames: Array<() => void> = [];
    const page = { isHidden: false };
    const store = await createOptimisticStore<Table>({
      dataDir: 'memory://notes',
      optimistic: [noteRows],
      schedule: (flush) => {
        if (page.isHidden) frames.push(flush);
        else setTimeout(flush, 0);
      },
      userId: 'user-a',
      watchdog: { startTimer: () => () => {} },
      worker,
      workspaceId: WS,
    });
    let isLocked = false;
    store.onLock((now) => (isLocked = now));
    let isOpen = true;
    const close = async (): Promise<void> => {
      if (isOpen) await store.destroy();
      isOpen = false;
    };
    closing.unshift(close);
    return {
      close,
      events,
      frames,
      isLeader: () => events.findLast((it) => it.kind === 'role')?.isLeader,
      isLocked: () => isLocked,
      page,
      store,
    };
  }
  return { engine: inner, records: () => records, sent, server, tab };
}
type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof browser>>['tab']>>;

/** The titles `name` shows in a tab, as the page has them. */
function watch(store: StoreHandle<Table>, name = 'notes') {
  let rows: Array<Row | null> = [];
  const source = store.source<object, Row>(name);
  const stop = source.subscribe({}, (delta: ProjectionDelta<Row>) => {
    if (delta.type === 'reset') rows = [...delta.result.rows];
    else if (delta.type === 'patch') for (const { pos, row } of delta.changes) rows[pos] = row;
  });
  return { source, stop, titles: () => rows.map((row) => row?.title) };
}

/** A row, a conflict, a quarantined write and an unsent write, all shown in a page of the tab. */
async function filled(context: Awaited<ReturnType<typeof browser>>, { store }: Tab) {
  await store.applyChanges('notes', [note('1', 'one'), note('2', 'two')]);
  const { answer } = context.server;
  context.server.answer = async () => ({
    currentRevision: 5,
    currentValue: { title: 'theirs' },
    type: 'conflict',
  });
  await store.emit(write('conflicted', 'mine', '2'));
  store.flush();
  await vi.waitFor(async () => expect((await store.syncState()).pending).toBe(0));
  context.server.answer = answer;
  await context.engine.exec(`CREATE TABLE statebloom_intent_quarantine (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, intent jsonb NOT NULL, reason text NOT NULL,
    schema_version integer, quarantined_at bigint NOT NULL);
    INSERT INTO statebloom_intent_quarantine (intent, reason, quarantined_at)
    VALUES ('{"id":"bad","title":"unreadable"}', 'status (invalid_value)', 1);`);
  await store.emit(write('unsent', 'edited'));
  context.sent.length = 0;
}

/** Everything a page may ask for. */
function reads({ store }: Tab): Record<string, () => Promise<unknown>> {
  return {
    conflicts: () => store.source('conflicts').query({}),
    inspect: () => store.inspect(),
    notes: () => store.source('notes').query({}),
    quarantine: () => store.source('quarantine').query({}),
    syncState: () => store.syncState(),
  };
}

async function expectLocked(tab: Tab): Promise<void> {
  const { store } = tab;
  for (const [name, read] of Object.entries(reads(tab))) {
    await expect(read(), name).rejects.toBeInstanceOf(StoreLockedError);
  }
  await expect(store.emit(write('refused', 'refused'))).rejects.toBeInstanceOf(StoreLockedError);
  await expect(store.applyChanges('notes', [note('3', 'refused')])).rejects.toBeInstanceOf(
    StoreLockedError
  );
  expect(tab.isLocked()).toBe(true);
}
/** What the store core last told the tab, which its own clock has no part in. */
const toldLocked = (tab: Tab): boolean | undefined =>
  tab.events.findLast((it) => it.kind === 'access')?.locked;
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe('without offlineLimitMs', () => {
  it('stores nothing, says nothing and never locks', async () => {
    const context = await browser({ offlineLimitMs: undefined });
    const tab = await context.tab('a');
    await tab.store.applyChanges('notes', [note('1', 'one')]);
    const keys = async () =>
      (await context.engine.query('SELECT key FROM statebloom_meta ORDER BY key')).rows;
    const before = await keys();
    await tab.store.confirmAccess();
    sleep(1000 * LIMIT);
    idle(2 * MINUTE);
    expect((await tab.store.source<object, Row>('notes').query({})).count).toBe(1);
    expect(await keys()).toEqual(before);
    expect(tab.events.some((it) => it.kind === 'access')).toBe(false);
    expect(tab.isLocked()).toBe(false);
  });
});

describe('a store past its offline limit', () => {
  it('gives nothing at a boot, sends nothing, and has everything after confirmAccess', async () => {
    const context = await browser();
    const first = await context.tab('a');
    await filled(context, first);
    await first.close();

    sleep(LIMIT + 1);
    const tab = await context.tab('b');
    const shown = ['notes', 'conflicts', 'quarantine'].map((name) => watch(tab.store, name));
    const states: SyncState<unknown>[] = [];
    tab.store.subscribeSyncState((state) => states.push(state));
    tab.store.flush();
    await expectLocked(tab);
    await settled();
    expect(shown.map((it) => it.titles())).toEqual([[], [], []]);
    expect(states).toEqual([]);
    expect(context.sent).toEqual([]);
    expect(JSON.stringify(tab.events)).not.toMatch(/theirs|edited|unreadable|one|two/);

    await tab.store.confirmAccess();
    expect(tab.isLocked()).toBe(false);
    await vi.waitFor(() =>
      expect(shown.map((it) => it.titles())).toEqual([
        ['edited', 'two'],
        ['theirs'],
        [expect.stringContaining('unreadable')],
      ])
    );
    await vi.waitFor(() => expect(context.sent).toEqual(['unsent']));
    expect(states.at(-1)).toMatchObject({ pending: 1 });
  });

  it('is cleared in every tab, and unlocked in every tab by one of them', async () => {
    const context = await browser();
    const leader = await context.tab('a');
    const follower = await context.tab('b');
    await filled(context, leader);
    const tabs = [leader, follower];
    const pages = tabs.flatMap(({ store }) => [
      watch(store),
      watch(store, 'conflicts'),
      watch(store, 'quarantine'),
    ]);
    const states: SyncState<unknown>[] = [];
    follower.store.subscribeSyncState((state) => states.push(state));
    await vi.waitFor(() => expect(pages.every((it) => it.titles().length > 0)).toBe(true));
    await vi.waitFor(() => expect(states).toHaveLength(1));

    sleep(LIMIT + 1);
    follower.store.flush(); // one request of one tab
    await vi.waitFor(() => expect(tabs.every((tab) => tab.isLocked())).toBe(true));
    expect(pages.map((it) => it.titles())).toEqual(pages.map(() => []));
    expect(states.at(-1)).toEqual({ pending: 1, rejects: [], retrying: [] });
    for (const tab of tabs) await expectLocked(tab);
    await settled();
    expect(context.sent).toEqual([]);

    await follower.store.confirmAccess();
    await vi.waitFor(() => expect(tabs.map((tab) => tab.isLocked())).toEqual([false, false]));
    await vi.waitFor(() =>
      expect(pages.map((it) => it.titles())).toEqual(
        tabs.flatMap(() => [['edited', 'two'], ['theirs'], [expect.stringContaining('unreadable')]])
      )
    );
    expect(context.sent).toEqual(['unsent']);
    // The subscriptions go on, with the writes of the page shown at once.
    const emitted = leader.store.emit(write('later', 'later'));
    await Promise.resolve();
    expect(pages[0]?.titles()).toEqual(['later', 'two']);
    await emitted;
    await vi.waitFor(() => expect(pages[3]?.titles()).toEqual(['later', 'two']));
  });

  it('stays locked across a change of the leader, and the next one unlocks it', async () => {
    const context = await browser();
    const first = await context.tab('a');
    const second = await context.tab('b');
    const third = await context.tab('c');
    await filled(context, first);
    const pages = [watch(second.store), watch(third.store)];
    await vi.waitFor(() => expect(pages.every((it) => it.titles().length > 0)).toBe(true));
    sleep(LIMIT + 1);
    first.store.flush();
    await vi.waitFor(() =>
      expect([first, second, third].map(toldLocked)).toEqual([true, true, true])
    );
    for (const tab of [second, third]) tab.events.length = 0;
    await first.close();
    await vi.waitFor(() => expect(second.isLeader()).toBe(true));
    await vi.waitFor(() => expect([second, third].map(toldLocked)).toEqual([true, true]));
    await expectLocked(second);
    await expectLocked(third);
    const late = await context.tab('d');
    await expectLocked(late);
    pages.push(watch(late.store));
    await settled();
    expect(pages.map((it) => it.titles())).toEqual([[], [], []]);
    expect(context.sent).toEqual([]);

    await third.store.confirmAccess();
    await vi.waitFor(() =>
      expect(pages.map((it) => it.titles())).toEqual(pages.map(() => ['edited', 'two']))
    );
    expect([second, third, late].map((tab) => tab.isLocked())).toEqual([false, false, false]);
    await vi.waitFor(() => expect(context.sent).toEqual(['unsent']));
  });

  it('unlocks for a confirmation that was made while no tab led', async () => {
    const context = await browser();
    const first = await context.tab('a');
    const second = await context.tab('b');
    await filled(context, first);
    const page = watch(second.store);
    sleep(LIMIT + 1);
    await expectLocked(second);
    const closed = first.close();
    const confirmed = second.store.confirmAccess();
    await closed;
    await confirmed;
    await vi.waitFor(() => expect(page.titles()).toEqual(['edited', 'two']));
  });

  it('is noticed without a request, within a minute, in every tab', async () => {
    const context = await browser();
    const tabs = [await context.tab('a'), await context.tab('b')];
    await filled(context, tabs[0]!);
    const pages = tabs.map(({ store }) => watch(store));
    await vi.waitFor(() => expect(pages.every((it) => it.titles().length > 0)).toBe(true));
    idle(LIMIT - MINUTE);
    await settled();
    expect(tabs.map((tab) => tab.isLocked())).toEqual([false, false]);
    idle(2 * MINUTE);
    await vi.waitFor(() => expect(pages.map((it) => it.titles())).toEqual([[], []]));
    expect(tabs.map((tab) => tab.isLocked())).toEqual([true, true]);
  });

  it('keeps the window a page asked for while it was locked', async () => {
    const context = await browser();
    const tab = await context.tab('a');
    await filled(context, tab);
    const page = watch(tab.store);
    sleep(LIMIT + 1);
    await expectLocked(tab);
    page.source.setWindow?.(1, 2);
    await settled();
    await tab.store.confirmAccess();
    await vi.waitFor(() => expect(page.titles()).toEqual(['two']));
  });

  it('drops the result of a query that ends after the limit', async () => {
    let gate = Promise.resolve();
    const context = await browser({ onQuery: () => gate });
    const tab = await context.tab('a');
    await filled(context, tab);
    const { promise, resolve } = Promise.withResolvers<void>();
    gate = promise;
    const read = tab.store.source('notes').query({});
    const refused = expect(read).rejects.toBeInstanceOf(StoreLockedError);
    await settled();
    tab.events.length = 0;
    sleep(LIMIT + 1);
    resolve();
    await refused;
    expect(JSON.stringify(tab.events)).not.toMatch(/one|two|edited/);
  });

  it('ends a flush under way, and sends the rest once it is unlocked', async () => {
    const context = await browser();
    const tab = await context.tab('a');
    await tab.store.applyChanges('notes', [note('1', 'one'), note('2', 'two')]);
    await tab.store.emit(write('first', 'x', '1'));
    await tab.store.emit(write('second', 'y', '2'));
    const answer = Promise.withResolvers<ServerResult<Note>>();
    context.server.answer = () => answer.promise;
    tab.store.flush();
    await vi.waitFor(() => expect(context.sent).toEqual(['first']));
    sleep(LIMIT + 1);
    answer.resolve({ rebaseSiblings: true, serverRevision: 2, type: 'ack' });
    await settled();
    expect(context.sent).toEqual(['first']);
    await tab.store.confirmAccess();
    await vi.waitFor(() => expect(context.sent).toEqual(['first', 'second']));
  });

  it('can be left, revoked, wiped and closed', async () => {
    const context = await browser();
    const leader = await context.tab('a');
    const follower = await context.tab('b');
    await filled(context, leader);
    sleep(LIMIT + 1);
    await expectLocked(leader);
    const count = async (table: string) =>
      (await context.engine.query(`SELECT * FROM ${table}`)).rows.length;
    await follower.store.evictProject(PROJECT);
    expect(await count('notes')).toBe(0);
    await leader.store.evict(WS);
    await leader.store.evict(WS, 'revoked');
    expect(await count('intents')).toBe(0);
    await expectLocked(follower);
    await follower.close();
    await leader.store.wipe();
    await expect(count('notes')).rejects.toThrow(/does not exist/);
  });

  it('is not unlocked by a confirmation as old as the lock', async () => {
    const onChange = vi.fn();
    const limit = createOfflineLimit({ limitMs: LIMIT, onChange });
    const engine = await openEngine({ dataDir: 'memory://' });
    closing.push(() => engine.close());
    await engine.exec('CREATE TABLE statebloom_meta (key text PRIMARY KEY, value text NOT NULL)');
    await limit.open(engine);
    sleep(LIMIT + 1);
    await limit.confirm(START + 1);
    // One the leader got to only now: the time it was made counts.
    expect(limit.isLocked()).toBe(false);
    sleep(2);
    expect(limit.isLocked()).toBe(true);
    await limit.confirm(START + 2);
    expect(limit.isLocked()).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith({ locked: true, until: START + 2 + LIMIT });
    limit.close();
  });
});

describe('a page that was asleep', () => {
  const wake = new EventTarget();
  beforeEach(() => {
    vi.stubGlobal('addEventListener', wake.addEventListener.bind(wake));
    vi.stubGlobal('removeEventListener', wake.removeEventListener.bind(wake));
  });

  it.each(['visibilitychange', 'pageshow', 'focus'])(
    'is empty before %s returns, whatever its worker does',
    async (type) => {
      const context = await browser();
      const leader = await context.tab('a');
      const follower = await context.tab('b');
      await filled(context, leader);
      const pages = [watch(leader.store), watch(follower.store)];
      await vi.waitFor(() => expect(pages.every((it) => it.titles().length === 2)).toBe(true));
      for (const { page } of [leader, follower]) page.isHidden = true;
      sleep(LIMIT + 1);
      wake.dispatchEvent(new Event(type));
      expect(pages.map((it) => it.titles())).toEqual([[], []]);
      expect(context.sent).toEqual([]);
      await expectLocked(leader);
      await expectLocked(follower);
    }
  );

  it('does not paint the rows that waited for its frame', async () => {
    const context = await browser();
    const tab = await context.tab('a');
    await filled(context, tab);
    const page = watch(tab.store);
    await vi.waitFor(() => expect(page.titles()).toEqual(['edited', 'two']));
    tab.page.isHidden = true;
    await tab.store.applyChanges('notes', [note('3', 'three')]);
    await vi.waitFor(() => expect(tab.frames.length).toBeGreaterThan(0));
    sleep(LIMIT + 1);
    for (const run of tab.frames.splice(0)) run();
    expect(page.titles()).toEqual([]);
  });

  it('gets its rows back also when only its own clock had passed the limit', async () => {
    const context = await browser();
    const tab = await context.tab('a');
    await filled(context, tab);
    const page = watch(tab.store);
    await vi.waitFor(() => expect(page.titles()).toHaveLength(2));
    sleep(LIMIT + 1);
    wake.dispatchEvent(new Event('focus'));
    sleep(-LIMIT); // before the worker looked
    expect(page.titles()).toEqual([]);
    await tab.store.confirmAccess();
    await vi.waitFor(() => expect(page.titles()).toEqual(['edited', 'two']));
    expect(tab.isLocked()).toBe(false);
  });
});

describe('the clock', () => {
  it('may fall back by five minutes, and locks the store when it falls back by more', async () => {
    const context = await browser();
    const tab = await context.tab('a');
    sleep(10 * MINUTE);
    const read = () => tab.store.source('notes').query({});
    await read();
    sleep(-5 * MINUTE);
    await read();
    sleep(-1);
    await expect(read()).rejects.toBeInstanceOf(StoreLockedError);
    sleep(6 * MINUTE); // right again: only the server's word unlocks
    await expect(read()).rejects.toBeInstanceOf(StoreLockedError);
    await tab.store.confirmAccess();
    await read();
  });

  it('is compared with the last time of use at a boot', async () => {
    const context = await browser();
    const first = await context.tab('a');
    sleep(30 * MINUTE);
    await first.store.source('notes').query({});
    await first.close();
    sleep(-6 * MINUTE);
    const tab = await context.tab('b');
    await expectLocked(tab);
    await tab.store.confirmAccess();
    await tab.store.source('notes').query({});
  });

  it('set forward locks early, and set right again the store takes the confirmation', async () => {
    const context = await browser();
    const tab = await context.tab('a');
    const year = 365 * 24 * 60 * MINUTE;
    sleep(year);
    await expectLocked(tab);
    await tab.store.confirmAccess(); // the last contact is now in the future
    sleep(-year);
    await expectLocked(tab);
    await tab.store.confirmAccess();
    await tab.store.source('notes').query({});
    sleep(LIMIT + 1);
    await expectLocked(tab);
  });
});

describe('the record', () => {
  it('is written once a minute at most, however often the store is used and confirmed', async () => {
    const context = await browser();
    const tab = await context.tab('a');
    const atBoot = context.records();
    for (let i = 0; i < 20; i++) {
      await tab.store.confirmAccess();
      await tab.store.source('notes').query({});
      sleep(1000);
    }
    expect(context.records()).toBe(atBoot);
    sleep(40_000);
    for (let i = 0; i < 5; i++) await tab.store.confirmAccess();
    expect(context.records()).toBe(atBoot + 1);
    // A boot goes by the record, which holds the last confirmation it was written with.
    await tab.close();
    sleep(LIMIT - MINUTE);
    const next = await context.tab('b');
    expect(next.isLocked()).toBe(false);

    // One made right after the time of use was written is written all the same: it may be the first for long.
    await next.store.confirmAccess();
    sleep(MINUTE);
    await next.store.source('notes').query({});
    const used = context.records();
    await next.store.confirmAccess();
    expect(context.records()).toBe(used + 1);
  });

  it('unlocks whole or not at all, wherever the store stops, and loses no write', async () => {
    const disk = new Disk();
    const engine = await disk.open();
    const context = await browser({ engine });
    const tab = await context.tab('a');
    await filled(context, tab);
    sleep(LIMIT + 1);
    await expectLocked(tab);
    const stops = new Set<Files>([disk.files]);
    disk.onFlush = async (store) => {
      stops.add(disk.files);
      await store();
      stops.add(disk.files);
    };
    await tab.store.confirmAccess();
    stops.add(disk.files);
    await tab.close();
    await engine.close();

    const found: boolean[] = [];
    for (const files of stops) {
      const next = await new Disk(files).open();
      const limit = createOfflineLimit({ limitMs: LIMIT, onChange: () => {} });
      const sent: string[] = [];
      const coordinator = await bootCoordinator<Note, Table>({
        engine: next,
        offlineLimit: limit,
        schema: SCHEMA,
        submit: {
          async submit({ id }) {
            sent.push(id);
            throw new Error('offline');
          },
        },
        userId: 'user-a',
        workspaceId: WS,
      });
      await coordinator.flush();
      const isLocked = limit.isLocked();
      expect(sent.includes('unsent')).toBe(!isLocked);
      const intents = coordinator.snapshot().intents.map((it) => it.id);
      expect(intents).toEqual([asIntentId('conflicted'), asIntentId('unsent')]);
      found.push(isLocked);
      limit.close();
      await next.close();
    }
    expect(found[0]).toBe(true);
    expect(found.at(-1)).toBe(false);
    expect(found.toSorted((a, b) => Number(b) - Number(a))).toEqual(found); // it does not go back
  });

  it('leaves the store locked when it cannot be written, and the next call unlocks it', async () => {
    const disk = new Disk();
    const engine = await disk.open();
    closing.push(() => engine.close());
    const context = await browser({ engine });
    const tab = await context.tab('a');
    await filled(context, tab);
    const page = watch(tab.store);
    sleep(LIMIT + 1);
    await expectLocked(tab);
    await settled(); // the time of use is stored
    disk.onFlush = () => Promise.reject(new Error('QuotaExceededError'));
    await expect(tab.store.confirmAccess()).rejects.toThrow('was not stored');
    expect(page.titles()).toEqual([]);
    disk.onFlush = (store) => store();
    await tab.store.confirmAccess();
    await vi.waitFor(() => expect(page.titles()).toEqual(['edited', 'two']));
  });

  it('takes a positive number of milliseconds and nothing else', () => {
    for (const limitMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => createOfflineLimit({ limitMs, onChange: () => {} })).toThrow(RangeError);
    }
  });
});
