// Which orders the two lanes of `runStoreCore` allow, over any arrivals and any durations.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createLanes, USER_REQUESTS_PER_CHUNK, type Lane, type Lanes, type Step } from './lanes.js';

interface Planned {
  /** The transactions of a step of the sync's lane. */
  readonly chunks: number;
  readonly followsWrites: boolean;
  readonly lane: Lane;
  /** Turns of the microtask queue one chunk, or the whole of another step, takes. */
  readonly takes: number;
  /** Turns before the next step is added. */
  readonly wait: number;
}

const turns = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i += 1) await Promise.resolve();
};

/** Resolves once every step added so far has run. */
const idle = (lanes: Lanes): Promise<void> =>
  new Promise((resolve) => {
    lanes.add({ lane: 'both', run: async () => resolve() });
  });

type Entry = `${'chunk' | 'end' | 'start'} ${number}`;

/** Runs `plan` and gives what happened, in order. */
async function trace(plan: ReadonlyArray<Planned>): Promise<Entry[]> {
  const lanes = createLanes();
  const log: Entry[] = [];
  for (const [index, { chunks, followsWrites, lane, takes, wait }] of plan.entries()) {
    const step: Step = {
      followsWrites,
      lane,
      async run(betweenChunks) {
        log.push(`start ${index}`);
        for (let chunk = 0; chunk < (lane === 'sync' ? chunks : 1); chunk += 1) {
          if (chunk > 0) await betweenChunks();
          log.push(`chunk ${index}`);
          await turns(takes);
        }
        log.push(`end ${index}`);
      },
    };
    lanes.add(step);
    await turns(wait);
  }
  await idle(lanes);
  return log;
}

const step = (lane: Lane, more: Partial<Planned> = {}): Planned => ({
  chunks: 1,
  followsWrites: false,
  lane,
  takes: 1,
  wait: 0,
  ...more,
});

const planned: fc.Arbitrary<Planned> = fc
  .record({
    chunks: fc.integer({ max: 4, min: 1 }),
    isFlush: fc.boolean(),
    lane: fc.constantFrom<Lane>('user', 'user', 'user', 'sync', 'sync', 'both'),
    takes: fc.integer({ max: 5, min: 0 }),
    wait: fc.integer({ max: 12, min: 0 }),
  })
  .map(({ isFlush, ...it }) => ({ ...it, followsWrites: it.lane === 'sync' && isFlush }));

describe('the lanes', () => {
  it('keep every order they promise', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(planned, { maxLength: 80 }), async (plan) => {
        const log = await trace(plan);
        const start = plan.map((_, index) => log.indexOf(`start ${index}`));
        const end = plan.map((_, index) => log.indexOf(`end ${index}`));
        for (const [later, { followsWrites, lane }] of plan.entries()) {
          expect(end[later]).toBeGreaterThanOrEqual(0);
          for (const [earlier, before] of plan.slice(0, later).entries()) {
            const isOrdered =
              before.lane === lane ||
              before.lane === 'both' ||
              lane === 'both' ||
              (followsWrites && before.lane === 'user');
            if (isOrdered) expect(start[later]).toBeGreaterThan(end[earlier] ?? 0);
          }
        }
      }),
      { numRuns: 300 }
    );
  });

  it('let a user step that arrives during a chunk run before the next one', async () => {
    const log = await trace([
      step('sync', { chunks: 3, takes: 5, wait: 3 }),
      step('user', { takes: 20 }),
      step('user'),
    ]);
    expect(log).toEqual([
      'start 0',
      'chunk 0',
      'start 1',
      'chunk 1',
      'end 1',
      'start 2',
      'chunk 2',
      'end 2',
      'chunk 0',
      'chunk 0',
      'end 0',
    ]);
  });

  it('let a user step in that arrives while several sync steps wait', async () => {
    const lanes = createLanes();
    const ran: string[] = [];
    const named = (name: string, lane: Lane): Step => ({
      lane,
      async run() {
        ran.push(name); // as a batch over an engine in memory, it never leaves the microtask queue
        await turns(3);
      },
    });
    setImmediate(() => lanes.add(named('write', 'user')));
    for (let n = 1; n <= 20; n += 1) lanes.add(named(`batch ${n}`, 'sync'));
    await expect.poll(() => ran.length).toBe(21);
    expect(ran.at(-1)).toBe('batch 20');
  });

  it(`run one chunk after ${USER_REQUESTS_PER_CHUNK} user steps, however many wait`, async () => {
    const users = USER_REQUESTS_PER_CHUNK * 10;
    const log = await trace([
      step('user', { takes: 5 }),
      step('sync', { chunks: 3 }),
      ...Array.from({ length: users }, () => step('user')),
    ]);
    const endedBefore = log.flatMap((entry, at) =>
      entry === 'chunk 1' ? [log.slice(0, at).filter((it) => it.startsWith('end')).length] : []
    );
    // And one more runs beside each chunk.
    expect(endedBefore).toEqual([0, 1, 2].map((n) => (n + 1) * USER_REQUESTS_PER_CHUNK + n));
  });

  it('take out a step that has not started, and one that has goes on', async () => {
    const lanes = createLanes();
    const ran: string[] = [];
    const named = (name: string): Step => ({
      lane: 'user',
      async run() {
        ran.push(name);
        await turns(3);
      },
    });
    const [first, second, third] = [named('first'), named('second'), named('third')];
    for (const it of [first, second, third]) lanes.add(it);
    await turns(1);
    lanes.drop(first);
    lanes.drop(second);
    await idle(lanes);
    expect(ran).toEqual(['first', 'third']);
  });
});
