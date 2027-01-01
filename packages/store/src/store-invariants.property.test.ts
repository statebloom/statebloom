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
type Foreign = Extract<Action, { kind: 'sync' }>['foreign'];
const sync = (foreign: fc.Arbitrary<Foreign>) =>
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

const foreign: fc.Arbitrary<Foreign> = fc.constantFrom(
  'none',
  'none',
  'none',
  'edit',
  'edit',
  'delete',
  'delete',
  'remake',
  'restart',
  'claim'
);

const action: fc.Arbitrary<Action> = fc.oneof(
  { arbitrary: write(fc.boolean()), weight: 8 },
  { arbitrary: write(fc.boolean()).map((it) => ({ ...it, isLate: true })), weight: 1 },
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
        'unheard',
        'blank'
      ),
    }),
    weight: 8,
  },
  { arbitrary: sync(foreign), weight: 5 },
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

const patternAt = (at: number): string => STATEMENTS[at]?.source ?? '';

/** A fault that waits for one of the statements whose pattern `isMeant`. */
const faultAt = (isMeant: (pattern: string) => boolean) =>
  fc
    .constantFrom(...STATEMENTS.keys().filter((at) => isMeant(patternAt(at))))
    .map((at): Action => ({ after: 0, at, isLasting: false, kind: 'fault' }));

const statement = (pattern: string): number => {
  const at = STATEMENTS.findIndex((it) => it.source === pattern);
  if (at < 0) throw new Error(`no statement has the pattern ${pattern}`);
  return at;
};
/** The statements of a sync step that delete, of its rows and of the log. */
const DELETES_TASK = statement('^DELETE FROM "tasks" WHERE "id"');
const COLLECTS = statement('^DELETE FROM statebloom_intents WHERE id');
const DROPS = statement(String.raw`^WITH change0 AS \(UPDATE .* DELETE FROM statebloom_intents`);
const REFUSES = statement(
  String.raw`^WITH change0 AS \(UPDATE statebloom_intents SET status = \$ WHERE`
);
const project = fc.constantFrom(1 as const, 2 as const);
const other = (it: 1 | 2): 1 | 2 => (it === 1 ? 2 : 1);

/** The create of a task that gets no answer until the store stops sending it, while other writes do. */
const unansweredCreate = (task: Extract<Action, { kind: 'write' }>): Action[] => {
  const other: Action = {
    field: 'title',
    isSent: true,
    isStale: false,
    kind: 'write',
    op: 'update',
    pick: 0,
    table: 'comments',
  };
  const judge: Action = { kind: 'answer', verdict: 'judge' };
  const busy: Action = { kind: 'answer', verdict: 'busy' };
  // One flush sends both, and the second attempt comes once the other write has its answer.
  const first: Action[] = [{ ...task, isSent: false }, other, busy, judge];
  return [...first, other, judge, { isUp: true, kind: 'connection' }, busy];
};

/** What was behind the defects of #1102 to #1109, #1121 and #1122, and the choice of #1128. */
const scenario: fc.Arbitrary<ReadonlyArray<Action>> = fc.oneof(
  // Another client deletes the row of a confirmed write and makes it again, and changes it once more before
  // the next write of the page.
  {
    arbitrary: fc
      .tuple(
        write(sent, fc.constantFrom('update', 'update', 'delete')),
        sync(fc.constantFrom('remake', 'restart', 'restart', 'restart')),
        write(sent, update),
        answer('judge', 'overtaken', 'overtaken')
      )
      .map(([it, batch, next, verdict]): Action[] => {
        const { pick: row, table: of } = it;
        // The last of the deleted rows is the one the page deleted.
        const remade = { ...batch, pick: it.op === 'delete' ? -1 : row, table: of };
        return [
          { ...it, isStale: false },
          { kind: 'answer', verdict: 'judge' },
          { ...remade, what: 'changes' },
          ...(batch.isSplit ? [{ ...remade, foreign: 'none' as const }] : []),
          { ...next, isStale: false, pick: row, table: of },
          verdict,
        ];
      }),
    weight: 13,
  },
  // A port that resolves without a verdict.
  {
    arbitrary: fc.tuple(write(sent), answer('blank')).map((its): Action[] => its),
    weight: 2,
  },
  // An edit fails while the feed's delete of its row is stored, and a revocation waits behind it.
  {
    arbitrary: fc
      .tuple(
        write(sent, fc.constant('create' as const)),
        write(fc.boolean(), update),
        // The edit stores the confirmed create again with itself.
        faultAt((it) => it === '^WITH .*INSERT INTO statebloom_intents .*"tasks"'),
        project,
        fc.nat({ max: 3 }),
        sync(fc.constant('delete'))
      )
      .map(([it, edit, fault, scope, n, batch]): Action[] => [
        { ...it, pick: scope - 1, table: 'tasks' },
        { kind: 'answer', verdict: 'judge' },
        ...(n > 0 ? [fault] : []),
        { ...edit, during: COLLECTS, pick: -1, table: 'tasks' },
        ...(n !== 1 ? [{ during: COLLECTS, kind: 'revoke' as const, scope }] : []),
        { ...batch, isSplit: false, pick: -1, table: 'tasks', what: 'changes' },
      ]),
    weight: 13,
  },
  // Two flushes: one repeats the create of a task whose id another client took, and one has reached the
  // comment on it. The server refuses the create while the feed's delete of the other task is stored.
  {
    arbitrary: fc
      .tuple(
        write(sent, fc.constant('create' as const)),
        write(fc.constant(false), update),
        write(fc.constant(false), fc.constant('create' as const)),
        sync(fc.constant('claim'))
      )
      .map(([task, edit, comment, batch]): Action[] => {
        const feed = {
          ...batch,
          isSplit: false,
          pick: -1,
          table: 'tasks',
          what: 'changes',
        } as const;
        return [
          { ...task, table: 'tasks' },
          { kind: 'answer', verdict: 'unheard' },
          feed,
          { ...edit, pick: 0, table: 'tasks' },
          { ...comment, pick: -1, table: 'comments' },
          { isUp: true, kind: 'connection' },
          { isUp: true, kind: 'connection' },
          { during: DELETES_TASK, kind: 'answer', verdict: 'refuse' },
          { during: DELETES_TASK, kind: 'answer', verdict: 'unheard' },
          { ...feed, foreign: 'delete' },
        ];
      }),
    weight: 12,
  },
  // Another client takes the id of a refused create, for a task of another project, and its comment arrives.
  {
    arbitrary: fc
      .tuple(
        write(sent, fc.constant('create' as const)),
        answer('refuse', 'refuse', 'unheard'),
        sync(fc.constant('claim')),
        project,
        fc.boolean()
      )
      .map(([task, verdict, batch, scope, isFirst]): Action[] => [
        { ...task, pick: other(scope) - 1, table: 'tasks' },
        verdict,
        { ...batch, isSplit: false, pick: scope - 1, table: 'comments', what: 'changes' },
        { kind: 'revoke', scope: isFirst ? scope : other(scope) },
      ]),
    weight: 3,
  },
  // A new task that refers to one of another project, and a comment on it, beside a conflict that makes the
  // revocation look at the whole log.
  {
    arbitrary: fc
      .tuple(
        write(sent, update),
        write(fc.boolean(), fc.constant('create' as const)),
        write(fc.boolean(), fc.constant('create' as const)),
        project
      )
      .map(([it, task, comment, scope]): Action[] => [
        { ...it, isStale: false },
        { kind: 'answer', verdict: 'overtaken' },
        { ...task, table: 'tasks' },
        { ...comment, pick: -1, table: 'comments' },
        { kind: 'revoke', scope },
      ]),
    weight: 2,
  },
  // The user drops a create without an answer, whose id another client may have taken. An edit of it or a
  // comment on it waits, or arrives just after.
  {
    arbitrary: fc
      .tuple(
        write(sent, fc.constant('create' as const)),
        write(fc.boolean(), fc.constantFrom('update', 'update', 'delete', 'create')),
        fc.nat({ max: 3 }).map((n) => n === 3),
        fc.constantFrom('claim', 'claim', 'none'),
        table,
        fc.nat({ max: 2 }).map((n) => n === 2)
      )
      .map(([task, it, isLate, foreign, of, isFaulty]): Action[] => [
        ...unansweredCreate({ ...task, table: 'tasks' }),
        {
          foreign,
          isRepeated: false,
          isSplit: false,
          kind: 'sync',
          pick: 0,
          table: of,
          what: 'changes',
        },
        {
          ...it,
          isLate,
          isStale: false,
          pick: -1,
          table: it.op === 'create' ? 'comments' : 'tasks',
        },
        ...(isFaulty ? [{ after: 0, at: DROPS, isLasting: false, kind: 'fault' as const }] : []),
        { choice: 'drop', kind: 'settle', pick: 0 },
        ...(isFaulty ? [{ choice: 'drop' as const, kind: 'settle' as const, pick: 0 }] : []),
        { choice: 'again', kind: 'settle', pick: 0 },
      ]),
    weight: 10,
  },
  // The server refuses a create whose id another client took, and the page has not heard of it when it edits
  // the row or comments on it.
  {
    arbitrary: fc
      .tuple(
        write(sent, fc.constant('create' as const)),
        write(fc.boolean(), fc.constantFrom('update', 'update', 'delete', 'create')),
        sync(fc.constant('claim')),
        fc.constantFrom('comments', 'tasks', 'tasks'),
        answer('judge', 'refuse'),
        fc.array(fc.tuple(settle, fc.boolean()), { maxLength: 2, minLength: 1 }),
        fc.nat({ max: 3 }).map((n) => n === 3)
      )
      .map(([task, it, batch, of, verdict, choices, isFaulty]): Action[] => {
        const isChild = it.op === 'create';
        const late = {
          ...it,
          isStale: false,
          pick: -1,
          table: isChild ? 'comments' : 'tasks',
        } as const;
        return [
          { ...task, table: 'tasks' },
          { ...batch, isSplit: false, table: of, what: 'changes' },
          // Before two choices, one waits when the refusal comes and one arrives after it.
          ...(choices.length > 1 ? [late] : []),
          ...(isFaulty
            ? [
                { after: 0, at: REFUSES, isLasting: false, kind: 'fault' as const },
                verdict,
                { isUp: true, kind: 'connection' as const },
              ]
            : []),
          { ...late, isLate: true },
          verdict,
          ...choices.flatMap(([choice, isAnswered]): Action[] => [
            { ...choice, pick: 0 },
            ...(isAnswered ? [{ kind: 'answer', verdict: 'judge' } as const] : []),
          ]),
        ];
      }),
    weight: 14,
  },
  // An answer, a write or a revocation in the middle of a step.
  {
    arbitrary: fc
      .tuple(
        fc.oneof(write(sent), answer('judge', 'refuse', 'blank', 'lost'), revoke),
        fc.constantFrom(...STATEMENTS.keys()),
        fc.oneof(sync(foreign), answer('judge', 'overtaken'))
      )
      .map(([it, during, step]): Action[] => [{ ...it, during }, step]),
    weight: 3,
  }
);

/** Actions that seldom come together by chance. */
const phrase: fc.Arbitrary<ReadonlyArray<Action>> = fc.oneof(
  { arbitrary: action.map((it) => [it]), weight: 12 },
  // A fault that waits for one statement.
  { arbitrary: faultAt(() => true).map((it) => [it]), weight: 14 },
  // A project's revocation that fails half-way, with a conflict or a create to attribute.
  {
    arbitrary: fc
      .tuple(
        write(sent, fc.constantFrom('update', 'update', 'create')),
        fc.oneof(
          {
            arbitrary: faultAt((it) =>
              /SELECT|RETURNING|\(id = |\\\("(?:task_id|id|project_id)/.test(it)
            ),
            weight: 9,
          },
          // The one that deletes a conflict alone.
          { arbitrary: faultAt((it) => it.includes('(id = ')), weight: 1 }
        ),
        fc.constantFrom(1 as const, 2 as const)
      )
      .map(([it, fault, scope]): Action[] => [
        { ...it, isStale: false },
        { kind: 'answer', verdict: 'overtaken' },
        fault,
        { kind: 'revoke', scope },
        { kind: 'revoke', scope: scope === 1 ? 2 : 1 },
      ]),
    weight: 10,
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
        faultAt(
          (it) =>
            !it.includes('DELETE') && /^\^(?:WITH|UPDATE|INSERT INTO statebloom_intents)/.test(it)
        ),
        write(fc.boolean(), update),
        fc.constantFrom('both', 'note', 'title'),
        answer('judge', 'judge', 'blank')
      )
      .map(([fault, it, field, verdict]): Action[] => [fault, it, { ...it, field }, verdict]),
    weight: 8,
  },
  // A comment on a task the server refuses.
  {
    arbitrary: fc
      .tuple(
        faultAt((it) => !it.includes('DELETE') && /^\^(?:WITH|UPDATE)/.test(it)),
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
  },
  { arbitrary: scenario, weight: 4 }
);

/**
 * `overlap`: how often of 4 an action starts before the store has come to rest from the one before. With 0,
 * none starts in the middle of a step either.
 */
const sequence = (overlap: number): fc.Arbitrary<Sequence> =>
  fc.record({
    actions: fc
      .tuple(
        // Most sequences open with a scenario: a revocation before it leaves little to play it on.
        fc.oneof(
          { arbitrary: fc.constant([]), weight: 1 },
          { arbitrary: fc.tuple(fc.tuple(scenario, fc.nat({ max: 3 }))), weight: 5 }
        ),
        fc.array(fc.tuple(phrase, fc.nat({ max: 3 })), {
          maxLength: SIZE.maxActions,
          minLength: 1,
          size: 'max',
        })
      )
      .map(([opening, phrases]) =>
        [...opening, ...phrases]
          .flatMap(([its, n]) =>
            its.map((it): Action => (n < overlap ? { ...it, overlaps: true } : it))
          )
          .filter((it) => overlap > 0 || it.during === undefined)
          .slice(0, SIZE.maxActions)
      ),
    ids: fc.constantFrom('integer', 'uuid'),
    isCrossed: fc.boolean(),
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
