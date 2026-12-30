// The store's invariants under random sequences of writes, answers, sync batches, revocations and failing
// statements (#691). store-invariants.ts has the actions, the invariants, the sizes and the seed, and
// store-model.ts plays a sequence against the real store core on a real PGlite.
//
// A failure prints the seed, the shrunk sequence and the invariant. The same seed fails the same way.
// `STATEBLOOM_STORE_INVARIANTS=release` plays the release size, 100 times as many sequences. That is a
// deliberate load: ask before you start it on a shared machine. `STATEBLOOM_STORE_INVARIANTS_SHARD=index/of`
// plays one part of the sequences, at its own seed; only shard 0 plays the tests of fixed cases.
import fc from 'fast-check';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CORPUS } from './test/store-invariants.corpus.js';
import {
  CI,
  INVARIANTS,
  REACHED,
  RELEASE,
  SEED,
  shardOf,
  type Invariant,
} from './test/store-invariants.js';
import {
  closeSharedEngine,
  emptyCoverage,
  playSequence,
  STATEMENTS,
  TABLES,
  type Action,
  type Defect,
  type Sequence,
} from './test/store-model.js';
import { scaledTimeout } from './test/timeout-scale.js';

const isRelease = process.env['STATEBLOOM_STORE_INVARIANTS'] === 'release';
const SIZE = isRelease ? RELEASE : CI;
const SHARD = shardOf(SIZE.sequences, process.env['STATEBLOOM_STORE_INVARIANTS_SHARD']);
const TIMEOUT_MS = scaledTimeout(120_000) * (SHARD.sequences / CI.sequences);
/** A test of fixed cases, which one shard plays for all. */
const once = it.runIf(SHARD.index === 0);

const pick = fc.nat({ max: 7 });
const table = fc.constantFrom(...TABLES);
const kind = <Kind extends Action['kind']>(name: Kind) => fc.constant(name);

const write = (
  isSent: fc.Arbitrary<boolean>,
  op: fc.Arbitrary<'create' | 'delete' | 'update'> = fc.constantFrom(
    'update',
    'update',
    'update',
    'create',
    'delete'
  )
) =>
  fc.record({
    field: fc.constantFrom('title', 'note', 'both'),
    isSent,
    isStale: fc.nat({ max: 4 }).map((n) => n === 4),
    kind: kind('write'),
    op,
    pick,
    table,
  });
const sync = (foreign: fc.Arbitrary<'delete' | 'edit' | 'none'>) =>
  fc.record({
    foreign,
    isRepeated: fc.boolean(),
    isSplit: fc.boolean(),
    kind: kind('sync'),
    pick,
    table,
    what: fc.constantFrom('changes', 'changes', 'snapshot'),
  });
const settle = fc.record({
  choice: fc.constantFrom('again', 'drop'),
  kind: kind('settle'),
  pick,
});
const revoke = fc.record({
  kind: kind('revoke'),
  scope: fc.constantFrom(1 as const, 1 as const, 2 as const, 2 as const, 'workspace' as const),
});

const action: fc.Arbitrary<Action> = fc.oneof(
  { arbitrary: write(fc.boolean()), weight: 8 },
  {
    arbitrary: fc.record({
      kind: kind('answer'),
      verdict: fc.constantFrom(
        'judge',
        'judge',
        'overtaken',
        'refuse',
        'busy',
        'limited',
        'lost',
        'unheard'
      ),
    }),
    weight: 8,
  },
  { arbitrary: sync(fc.constantFrom('none', 'none', 'edit', 'delete')), weight: 5 },
  { arbitrary: settle, weight: 4 },
  {
    arbitrary: fc.record({
      after: fc.nat({ max: 12 }),
      isLasting: fc.nat({ max: 3 }).map((n) => n === 3),
      kind: kind('fault'),
    }),
    weight: 3,
  },
  { arbitrary: fc.record({ isUp: fc.boolean(), kind: kind('connection') }), weight: 2 },
  { arbitrary: revoke, weight: 1 }
);

const answer = (...verdicts: Extract<Action, { kind: 'answer' }>['verdict'][]) =>
  fc.record({ kind: kind('answer'), verdict: fc.constantFrom(...verdicts) });
const sent = fc.constant(true);
const update = fc.constant('update' as const);

/** A fault that waits for one of the statements whose pattern `isMeant`. */
const faultAt = (isMeant: (pattern: string) => boolean) =>
  fc
    .constantFrom(...STATEMENTS.keys().filter((at) => isMeant(STATEMENTS[at]?.source ?? '')))
    .map((at): Action => ({ after: 0, at, isLasting: false, kind: 'fault' }));

/** Actions that seldom come together by chance. */
const phrase: fc.Arbitrary<ReadonlyArray<Action>> = fc.oneof(
  { arbitrary: action.map((it) => [it]), weight: 12 },
  // A fault that waits for one statement.
  { arbitrary: faultAt(() => true).map((it) => [it]), weight: 6 },
  // A project's revocation that fails half-way, with a conflict or a create to attribute.
  {
    arbitrary: fc
      .tuple(
        write(sent, fc.constantFrom('update', 'update', 'create')),
        faultAt((it) => /SELECT|RETURNING|\(id = |\\\("(?:task_id|id|project_id)/.test(it)),
        fc.constantFrom(1 as const, 2 as const)
      )
      .map(([it, fault, scope]): Action[] => [
        { ...it, isStale: false },
        { kind: 'answer', verdict: 'overtaken' },
        fault,
        { kind: 'revoke', scope },
        { kind: 'revoke', scope: scope === 1 ? 2 : 1 },
      ]),
    weight: 6,
  },
  // The same for the workspace.
  {
    arbitrary: faultAt((it) => it.includes('workspace_id')).map((fault): Action[] => [
      fault,
      { kind: 'revoke', scope: 'workspace' },
    ]),
    weight: 1,
  },
  // A batch that fails, of changes or a snapshot, and the one that makes up for it.
  {
    arbitrary: fc
      .tuple(
        faultAt((it) => /^\^(?:INSERT INTO|DELETE FROM) "(?!.*\\\()/.test(it)),
        sync(fc.constantFrom('edit', 'delete', 'delete'))
      )
      .map(([fault, it]): Action[] => [fault, it, { ...it, foreign: 'none' }]),
    weight: 5,
  },
  // A notice for the user, or a conflict that a revocation finds.
  {
    arbitrary: fc.tuple(
      write(sent, update),
      answer('overtaken', 'overtaken', 'refuse'),
      fc.oneof(settle, settle, revoke)
    ),
    weight: 3,
  },
  // A dismissal, or a collection, that the store cannot do.
  {
    arbitrary: fc
      .tuple(
        faultAt((it) => it.startsWith('^DELETE FROM statebloom_intents WHERE id')),
        settle
      )
      .map(([fault, it]): Action[] => [fault, it, it]),
    weight: 1,
  },
  // A revocation while the tasks of the other project are in the half of a snapshot still to come, and what
  // the feed of the comments sends after it.
  {
    arbitrary: fc
      .tuple(
        write(fc.boolean(), fc.constantFrom('update', 'create')),
        sync(fc.constant('none')),
        fc.constantFrom(1 as const, 2 as const),
        sync(fc.constantFrom('edit', 'delete'))
      )
      .map(([it, snapshot, scope, next]): Action[] => [
        { ...it, table: 'comments' },
        { ...snapshot, isSplit: true, table: 'tasks', what: 'snapshot' },
        { kind: 'revoke', scope },
        { ...next, isSplit: false, table: 'comments', what: 'changes' },
      ]),
    weight: 1,
  },
  // A write that replaces an unsent one, or that the answer to the one before it rebases.
  {
    arbitrary: fc
      .tuple(
        faultAt((it) => /^\^(?:WITH|UPDATE)/.test(it)),
        write(fc.boolean(), update),
        fc.constantFrom('both', 'note', 'title'),
        answer('judge')
      )
      .map(([fault, it, field, verdict]): Action[] => [fault, it, { ...it, field }, verdict]),
    weight: 4,
  },
  // A comment on a task the server refuses.
  {
    arbitrary: fc
      .tuple(
        faultAt((it) => /^\^(?:WITH|UPDATE)/.test(it)),
        write(sent, fc.constant('create' as const)),
        write(sent, fc.constant('create' as const)),
        answer('judge', 'refuse', 'refuse')
      )
      .map(([fault, task, comment, verdict]): Action[] => [
        fault,
        { ...task, table: 'tasks' },
        // The newest task the page shows.
        { ...comment, pick: -1, table: 'comments' },
        verdict,
      ]),
    weight: 4,
  }
);

/** `overlap`: how often of 4 an action starts before the store has come to rest from the one before. */
const sequence = (overlap: number): fc.Arbitrary<Sequence> =>
  fc.record({
    actions: fc
      .array(fc.tuple(phrase, fc.nat({ max: 3 })), {
        maxLength: SIZE.maxActions,
        minLength: 1,
        size: 'max',
      })
      .map((phrases) =>
        phrases
          .flatMap(([its, n]) =>
            its.map((it): Action => (n < overlap ? { ...it, overlaps: true } : it))
          )
          .slice(0, SIZE.maxActions)
      ),
    ids: fc.constantFrom('integer', 'uuid'),
  });

/** The seeded fault each invariant has to find, in the engine or the server of the test. */
const DEFECTS: Record<Invariant, Defect> = {
  'stored means kept': {
    rewrite: (sql) => (sql.includes('INSERT INTO statebloom_intents') ? undefined : sql),
  },
  'revoked means gone': {
    rewrite: (sql) => (sql.startsWith('DELETE FROM "comments" WHERE ("task_id"') ? undefined : sql),
  },
  'a revocation removes nothing else': {
    rewrite: (sql) =>
      sql.startsWith('DELETE FROM "comments" WHERE ("task_id"') ? 'DELETE FROM "comments"' : sql,
  },
  'no silent overwrite': {
    tamper: (answer) => (answer.kind === 'conflict' ? { kind: 'reject' } : answer),
  },
  'one answer everywhere': {
    rewrite: (sql) =>
      sql.startsWith('DELETE FROM statebloom_intents WHERE id = ANY') ? undefined : sql,
  },
  'unsent writes get sent': { tamper: () => 'none' },
};

beforeEach(() => {
  // The store logs each failure the sequences ask for.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
afterAll(closeSharedEngine);

describe('the invariants of the store', () => {
  it('are tested on every sequence of a run split over shards', () => {
    const shards = Array.from({ length: 7 }, (_, index) =>
      shardOf(RELEASE.sequences, `${index}/7`)
    );
    expect(shards.reduce((sum, it) => sum + it.sequences, 0)).toBe(RELEASE.sequences);
    expect(new Set(shards.map((it) => it.seed)).size).toBe(7);
    expect(shardOf(CI.sequences)).toEqual({ index: 0, seed: SEED, sequences: CI.sequences });
    for (const value of ['', '1', '10/10', '0/0', '-1/2']) {
      expect(() => shardOf(CI.sequences, value), value).toThrow('a shard is');
    }
  });

  once('hold for the sequences that once broke them', async () => {
    for (const { issue, ...it } of CORPUS) {
      await playSequence(it).catch((error: unknown) => {
        throw new Error(`the sequence of #${issue} fails again`, { cause: error });
      });
    }
  });

  it(
    `hold for ${SHARD.sequences} random sequences`,
    async () => {
      const coverage = emptyCoverage();
      await fc.assert(
        fc.asyncProperty(sequence(1), (it) => playSequence(it, { coverage })),
        { numRuns: SHARD.sequences, seed: SHARD.seed }
      );
      // Counted at a fixed seed, so chance decides nothing.
      const rare = Object.entries(coverage.actions).filter(([, n]) => n < REACHED.action);
      expect(rare, 'actions reached too seldom').toEqual([]);
      const seldom = [...coverage.statements]
        .map((sql) => [coverage.failed.get(sql) ?? 0, sql] as const)
        .filter(([n]) => n < REACHED.failedStatement);
      expect(seldom, 'statements that failed too seldom').toEqual([]);
    },
    TIMEOUT_MS
  );

  once.each(Object.keys(INVARIANTS) as Invariant[])(
    'would find a store in which "%s" does not hold, the same way each time',
    async (invariant) => {
      const property = fc.asyncProperty(sequence(0), (it) =>
        playSequence(it, { defect: DEFECTS[invariant] })
      );
      const options = { endOnFailure: true, numRuns: CI.sequences, seed: SEED };
      const found = await fc.check(property, options);
      expect(found.failed).toBe(true);
      expect(String(found.errorInstance)).toContain(`"${invariant}" does not hold`);
      const again = await fc.check(property, options);
      expect(again.counterexamplePath).toBe(found.counterexamplePath);
      expect(String(again.errorInstance)).toBe(String(found.errorInstance));
    },
    scaledTimeout(60_000)
  );
});
