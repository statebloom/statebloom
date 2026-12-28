// @vitest-environment node
//
// The store in real browsers, over PGlite's own browser storage: a write whose `emit` resolved
// survives the death of its worker, and after `wipe()` nothing the store wrote may be left for
// script on the origin to read. The storage scan does not know PGlite's names, so these tests
// also fail when a PGlite release stores a data directory elsewhere than `removeDataDir` expects.
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import { describe, expect, it } from 'vitest';

import type { Harness, Stored } from './__fixtures__/data-dir/page.js';
import { browserSuite, serveStorePage } from './test/store-browser.js';
import { scaledTimeout as scaled } from './test/timeout-scale.js';

declare const harness: Harness; // in the page: the functions given to `evaluate` run there

const EMPTY: Stored = { databases: [], directories: [], hasMarker: false, registered: [] };

const served = serveStorePage();

const PG = '/pglite/notes/a';
const CASES = [
  { type: chromium, dataDir: 'idb://notes/a', databases: [PG], directories: [] },
  {
    type: chromium,
    dataDir: 'memfs2opfs://notes-a',
    databases: [],
    directories: ['notes-a'],
  },
  { type: firefox, dataDir: 'idb://notes/a', databases: [PG], directories: [] },
  { type: webkit, dataDir: 'idb://notes/a', databases: [PG], directories: [] },
];
const POOL_CASES = [
  {
    type: chromium,
    dataDir: 'opfs-ahp://notes-a',
    databases: [],
    directories: ['notes-a'],
  },
  {
    type: firefox,
    dataDir: 'opfs-ahp://notes-a',
    databases: [],
    directories: ['notes-a'],
  },
];

// How long one boot of these cases may take. They start while other suites load the machine. On a
// hosted runner, creating the `opfs-ahp://` store took 4 s alone and 41 s then, near
// `createStore`'s own 60 s, against 13 s for `idb://`. It writes the new database with synchronous
// calls, which took Chromium nine times as long here as in a context with a profile on disk.
const BOOT_LIMIT = scaled(60_000);

const wipes = ({ type, dataDir, databases, directories }: (typeof CASES)[number]): void => {
  const suite = browserSuite(type, served);

  it(
    `leaves nothing of the store in ${type.name()}, and the next user boots an empty one`,
    async () => {
      const options = { bootTimeoutMs: BOOT_LIMIT, dataDir };
      const page = await suite.tab();
      await page.evaluate(async (options) => {
        await harness.open(options);
        await harness.write();
        await harness.destroy();
      }, options);
      // The scan sees what a closed store leaves, where `removeDataDir` expects it.
      expect(await page.evaluate(() => harness.stored())).toEqual({
        databases,
        directories,
        hasMarker: true,
        registered: [dataDir],
      });

      await page.evaluate(async (options) => {
        await harness.open(options);
        await harness.wipe();
      }, options);
      expect(await page.evaluate(() => harness.stored())).toEqual(EMPTY);

      await page.evaluate(async (options) => {
        await harness.open({ ...options, userId: 'user-b' });
        await harness.destroy();
      }, options);
      expect((await page.evaluate(() => harness.stored())).hasMarker).toBe(false);
    },
    3 * BOOT_LIMIT + scaled(30_000) // three boots, and what is done between them
  );
};

// These cases run at once: each launches its own browser and opens its own storage, and one after
// another they took most of the package's test time in CI.
describe.concurrent.each(CASES)('wipe() of $dataDir', wipes);

// These run alone, one after the other. This storage writes the most, and beside another case a
// hosted runner was so slow that `wipe()` gave up after its 30 s, a limit of the product that no test
// stretches.
describe.each(POOL_CASES)('wipe() of $dataDir', wipes);

describe('a store worker killed mid-write', () => {
  const suite = browserSuite(chromium, served);

  it(
    'keeps and sends every write of idb:// whose emit resolved',
    async () => {
      const page = await suite.tab();
      const resolved = await page.evaluate(async () => {
        await harness.open({ dataDir: 'idb://notes', single: true });
        return harness.emitAndKill(50, 5);
      });
      // The kill landed with writes still in flight.
      expect(resolved.length).toBeGreaterThanOrEqual(5);
      expect(resolved.length).toBeLessThan(50);

      await page.evaluate(() =>
        harness.open({ dataDir: 'idb://notes', single: true, online: true })
      );
      await expect
        .poll(() => page.evaluate(() => harness.sent()), { timeout: scaled(30_000) })
        .toEqual(expect.arrayContaining(resolved));
    },
    scaled(90_000)
  );
});

const FOUND = {
  applyChanges: { intents: 1, notes: ['synced'] },
  boot: { intents: 0, notes: [] },
  evictProject: { intents: 0, notes: [] },
  revokeWorkspace: { intents: 0, notes: [] },
} as const;

// `memfs2opfs://` is left out where the test browser has no origin private file system to give it.
const COMMIT_CASES = [
  { type: chromium, dataDir: 'idb://commits' },
  { type: chromium, dataDir: 'memfs2opfs://commits' },
  { type: firefox, dataDir: 'idb://commits' },
  { type: firefox, dataDir: 'memfs2opfs://commits' },
  { type: webkit, dataDir: 'idb://commits' },
];

describe.concurrent.each(COMMIT_CASES)(
  'a worker killed right after a commit to $dataDir resolved',
  ({ type, dataDir }) => {
    const suite = browserSuite(type, served);
    const commits = Object.keys(FOUND) as (keyof typeof FOUND)[];

    it(
      `leaves it for the next boot in ${type.name()}`,
      async () => {
        const page = await suite.tab();
        const found: Record<string, unknown> = {};
        for (const commit of commits) {
          const store = `${dataDir}-${commit}`;
          await page.evaluate((request) => harness.commitAndKill(request), {
            commit,
            dataDir: store,
          });
          found[commit] = await page.evaluate((request) => harness.commitAndKill(request), {
            dataDir: store,
          });
        }
        expect(found).toEqual(FOUND);
      },
      2 * commits.length * BOOT_LIMIT
    );
  }
);

describe('wipe() and what has the data directory open', () => {
  const suite = browserSuite(chromium, served);

  it('removes it for a worker that does not use createMultiTabRuntime', async () => {
    const page = await suite.tab();
    await page.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes', single: true });
      await harness.write();
      await harness.wipe();
    });
    expect(await page.evaluate(() => harness.stored())).toEqual(EMPTY);
  });

  it.each([
    ['idb://./notes', '/pglite/notes'],
    ['idb://other/../notes', '/pglite/notes'],
    ['idb://../notes', '/notes'],
  ])('removes %s where PGlite stores it', async (dataDir, database) => {
    const page = await suite.tab();
    await page.evaluate(async (dir) => {
      await harness.open({ dataDir: dir });
      await harness.write();
      await harness.destroy();
    }, dataDir);
    expect(await page.evaluate(() => harness.stored())).toMatchObject({
      databases: [database],
      hasMarker: true,
    });
    await page.evaluate(async (dir) => {
      await harness.open({ dataDir: dir });
      await harness.wipe();
    }, dataDir);
    expect(await page.evaluate(() => harness.stored())).toEqual(EMPTY);
  });

  it('asked for by a follower tab, removes it before it resolves and closes the leader tab', async () => {
    const leader = await suite.tab();
    const follower = await suite.tab();
    await leader.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes' });
      await harness.write();
    });
    await follower.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes' });
      await harness.wipe();
    });
    expect(await follower.evaluate(() => harness.stored())).toEqual(EMPTY);
    await expect.poll(() => leader.evaluate(() => harness.failures())).toEqual(['store-wiped']);
  });

  it('is removed by a revocation of the workspace that erases, and by no other', async () => {
    const leader = await suite.tab();
    const follower = await suite.tab();
    await leader.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes' });
      await harness.write();
      await harness.revoke(false);
      await harness.destroy();
    });
    expect(await leader.evaluate(() => harness.stored())).toMatchObject({ hasMarker: true });
    await leader.evaluate(() => harness.open({ dataDir: 'idb://notes' }));
    await follower.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes' });
      await harness.revoke(true);
    });
    expect(await follower.evaluate(() => harness.stored())).toEqual(EMPTY);
    await expect.poll(() => leader.evaluate(() => harness.failures())).toEqual(['store-wiped']);
  });

  it('reaches the leader from a tab that spells the directory differently', async () => {
    const leader = await suite.tab();
    const follower = await suite.tab();
    await leader.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes' });
      await harness.write();
    });
    await follower.evaluate(async () => {
      await harness.open({ dataDir: 'idb://./notes' });
      await harness.wipe();
    });
    expect(await follower.evaluate(() => harness.stored())).toEqual(EMPTY);
    await expect.poll(() => leader.evaluate(() => harness.failures())).toEqual(['store-wiped']);
  });

  it('is removed by a takeover while tabs of the previous user are attached', async () => {
    const previous = await suite.tab();
    const next = await suite.tab();
    await previous.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes' });
      await harness.write();
    });
    await next.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes', takeOver: true, userId: 'user-b' });
      await harness.destroy();
    });
    expect(await next.evaluate(() => harness.stored())).toEqual({
      databases: ['/pglite/notes'],
      directories: [],
      hasMarker: false,
      registered: ['idb://notes'],
    });
  });

  it('rejects while something outside the store holds an IndexedDB connection, in every tab that asked', async () => {
    const holder = await suite.tab();
    const leader = await suite.tab();
    const follower = await suite.tab();
    await leader.evaluate(() => harness.open({ dataDir: 'idb://notes' }));
    await follower.evaluate(() => harness.open({ dataDir: 'idb://notes' }));
    await holder.evaluate(() => harness.holdDatabase('/pglite/notes'));

    const outcome = (page: Page) =>
      page.evaluate(() =>
        harness.wipe().then(
          () => 'resolved',
          (error: Error) => error.message
        )
      );
    const outcomes = await Promise.all([outcome(follower), outcome(leader)]);
    expect(outcomes).toEqual([
      expect.stringContaining('was not removed in time'),
      expect.stringContaining('was not removed in time'),
    ]);

    // The browser finishes the deletion when the last connection closes, and a retry then succeeds.
    // The registry keeps its mark until a boot of the store has made sure.
    await holder.evaluate(() => harness.release());
    await leader.evaluate(() => harness.removeDataDir('idb://notes'));
    expect(await leader.evaluate(() => harness.stored())).toEqual({
      ...EMPTY,
      registered: ['idb://notes'],
    });
    await leader.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes' });
      await harness.wipe();
    });
    expect(await leader.evaluate(() => harness.stored())).toEqual(EMPTY);
  });
});

describe.concurrent.each([{ type: chromium }, { type: firefox }, { type: webkit }])(
  'a directory of one workspace, asked for another',
  ({ type }) => {
    const suite = browserSuite(type, served);

    it(
      `refuses it, to a second tab and later, and keeps its unsent write in ${type.name()}`,
      // The imported `expect` polls for the current test, which any concurrent test clears as it ends.
      async ({ expect }) => {
        const first = await suite.tab();
        const second = await suite.tab();
        const bootTimeoutMs = BOOT_LIMIT;
        const outcome = (page: Page) =>
          page.evaluate(
            (options) =>
              harness.open(options).then(
                () => 'opened',
                (error: { failure?: string }) => error.failure
              ),
            {
              bootTimeoutMs,
              dataDir: 'idb://notes',
              workspaceId: '22222222-2222-4222-8222-222222222222',
            }
          );
        await first.evaluate(
          async (options) => {
            await harness.open(options);
            await harness.write();
          },
          { bootTimeoutMs, dataDir: 'idb://notes' }
        );
        expect(await outcome(second)).toBe('store-workspace'); // by the leader
        await first.evaluate(() => harness.destroy());
        expect(await outcome(second)).toBe('store-workspace'); // by the store

        await first.evaluate((options) => harness.open(options), {
          bootTimeoutMs,
          dataDir: 'idb://notes',
          online: true,
        } as const);
        await expect
          .poll(() => first.evaluate(() => harness.sent().length), { timeout: scaled(30_000) })
          .toBe(1);
      },
      3 * BOOT_LIMIT + scaled(30_000)
    );
  }
);

// `idb://` is not among them: the browser deletes a database whole.
describe.concurrent.each([{ type: chromium }, { type: firefox }])(
  'a removal that was cut short',
  ({ type }) => {
    const suite = browserSuite(type, served);

    it(
      `is finished by the next one, wherever it stopped, in ${type.name()}`,
      async () => {
        const page = await suite.tab();
        const stops: number[] = [];
        for (const dataDir of ['opfs-ahp://notes', 'memfs2opfs://notes']) {
          const options = { bootTimeoutMs: BOOT_LIMIT, dataDir, single: true } as const;
          await page.evaluate(async (options) => {
            await harness.open(options);
            await harness.write();
            await harness.destroy();
          }, options);
          expect((await page.evaluate(() => harness.stored())).hasMarker).toBe(true);
          stops.push(await page.evaluate((dir) => harness.removeInSteps(dir), dataDir));
          expect(await page.evaluate(() => harness.stored())).toEqual(EMPTY);
        }
        // The pool's two entries and its directory; all that Postgres keeps, and its directory.
        expect(stops[0]).toBe(3);
        expect(stops[1]).toBeGreaterThan(15);
      },
      2 * BOOT_LIMIT + scaled(30_000)
    );
  }
);

describe('removeDataDir', () => {
  const suite = browserSuite(chromium, served);

  it('waits for an OPFS file that is still open, and rejects when it stays open', async () => {
    const page = await suite.tab();
    const outcome = await page.evaluate(async () => {
      await harness.open({ dataDir: 'opfs-ahp://notes' });
      await harness.destroy();
      await harness.holdPoolFile('notes');
      const rejection = await harness.removeDataDir('opfs-ahp://notes').then(
        () => 'resolved',
        (error: Error) => error.message
      );
      const retry = harness.removeDataDir('opfs-ahp://notes');
      await harness.release();
      await retry;
      return rejection;
    });
    expect(outcome).toContain('was not removed in time');
    // The registry is the runtime's: the next boot makes an empty store under the same entry.
    expect(await page.evaluate(() => harness.stored())).toEqual({
      ...EMPTY,
      registered: ['opfs-ahp://notes'],
    });
  });

  it('keeps an opfs-ahp store nested in the directory it removes', async () => {
    const page = await suite.tab();
    await page.evaluate(async () => {
      await harness.open({ dataDir: 'opfs-ahp://notes/archive' });
      await harness.write();
      await harness.destroy();
      await harness.open({ dataDir: 'opfs-ahp://notes' });
      await harness.wipe();
    });
    expect((await page.evaluate(() => harness.stored())).hasMarker).toBe(true);
    await page.evaluate(() => harness.removeDataDir('opfs-ahp://notes/archive'));
    expect((await page.evaluate(() => harness.stored())).hasMarker).toBe(false);
  });

  /** Creates a store at `dataDir` holding one synced row and one unsent write, and closes it. */
  const seed = (page: Page, dataDir: string) =>
    page.evaluate(async (dir) => {
      await harness.open({ dataDir: dir, single: true });
      await harness.write();
      await harness.destroy();
    }, dataDir);
  /** Boots `dataDir` online; resolves once its server has received `count` unsent writes in all. */
  async function expectUnsentWriteKept(page: Page, dataDir: string, count: number): Promise<void> {
    await page.evaluate(
      (dir) => harness.open({ dataDir: dir, single: true, online: true }),
      dataDir
    );
    await expect
      .poll(() => page.evaluate(() => harness.sent().length), { timeout: scaled(10_000) })
      .toBe(count);
    await page.evaluate(() => harness.destroy());
  }
  const removal = (page: Page, dataDir: string) =>
    page.evaluate(
      (dir) =>
        harness.removeDataDir(dir).then(
          () => 'resolved',
          (error: Error) => error.message
        ),
      dataDir
    );

  it.each(['memfs2opfs://notes/archive', 'opfs-ahp://notes/archive'])(
    'keeps %s when memfs2opfs://notes, where no store was created, is removed',
    async (nested) => {
      const page = await suite.tab();
      await seed(page, nested);
      expect(await removal(page, 'memfs2opfs://notes')).toBe('resolved');
      await expectUnsentWriteKept(page, nested, 1);
    },
    scaled(60_000)
  );

  it(
    'wipes a memfs2opfs store and keeps the stores, files and siblings around it',
    async () => {
      const page = await suite.tab();
      await seed(page, 'memfs2opfs://notes');
      await seed(page, 'memfs2opfs://notes/archive');
      await seed(page, 'opfs-ahp://notes/pool');
      await seed(page, 'memfs2opfs://notes-b');
      await page.evaluate(() => harness.putFile('notes', 'readme.txt'));

      await page.evaluate(async () => {
        await harness.open({ dataDir: 'memfs2opfs://notes', single: true });
        await harness.wipe();
      });

      // Nothing of the wiped store is left, under any name.
      expect(await page.evaluate(() => harness.entries('notes'))).toEqual([
        'archive',
        'pool',
        'readme.txt',
      ]);
      await expectUnsentWriteKept(page, 'memfs2opfs://notes/archive', 1);
      await expectUnsentWriteKept(page, 'opfs-ahp://notes/pool', 2);
      await expectUnsentWriteKept(page, 'memfs2opfs://notes-b', 3);
      // Removing it again finds no store there and still leaves the others.
      expect(await removal(page, 'memfs2opfs://notes')).toBe('resolved');
      expect(await page.evaluate(() => harness.entries('notes'))).toHaveLength(3);
    },
    scaled(90_000)
  );

  it(
    'refuses, deleting nothing, when a store is nested inside the files of the one it removes',
    async () => {
      const page = await suite.tab();
      await seed(page, 'memfs2opfs://notes');
      await seed(page, 'memfs2opfs://notes/base/archive');
      const before = await page.evaluate(() => harness.entries('notes'));

      expect(await removal(page, 'memfs2opfs://notes')).toContain('another store');

      expect(await page.evaluate(() => harness.entries('notes'))).toEqual(before);
      await expectUnsentWriteKept(page, 'memfs2opfs://notes/base/archive', 1);
    },
    scaled(60_000)
  );

  it.each([
    ['memfs2opfs://notes', 'memfs2opfs://notes/base'],
    ['opfs-ahp://notes', 'opfs-ahp://notes/data'],
    ['opfs-ahp://notes', 'memfs2opfs://notes/data'],
  ])(
    'refuses to remove %s when the only store there is %s, named like its files',
    async (dataDir, nested) => {
      const page = await suite.tab();
      await seed(page, nested);
      expect(await removal(page, dataDir)).toContain('another store');
      await expectUnsentWriteKept(page, nested, 1);
    },
    scaled(60_000)
  );

  it('finds the database of a path with empty segments, and ignores a directory never created', async () => {
    const page = await suite.tab();
    await page.evaluate(async () => {
      await harness.open({ dataDir: 'idb://notes//a/' });
      await harness.destroy();
    });
    expect((await page.evaluate(() => harness.stored())).databases).toEqual([PG]);
    await page.evaluate(async () => {
      await harness.removeDataDir('idb://notes//a/');
      await harness.removeDataDir('idb://never-created');
      await harness.removeDataDir('opfs-ahp://never/created');
      await harness.removeDataDir('memory://');
    });
    expect(await page.evaluate(() => harness.stored())).toEqual({
      ...EMPTY,
      registered: ['idb://notes/a'],
    });
  });
});
