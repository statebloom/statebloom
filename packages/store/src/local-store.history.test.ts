// The step history of `createLocalStore` against its live log: the newest step reads the field values
// the live projection shows, whatever revisions the acks carried and however short the history is.
import { rowKey } from './id-key.js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId, type EntityId, type IntentId } from '@statebloom/core';
import { createLocalStore, plainSignalFactory, type LocalStore } from './local-store.js';
import { project, type ServerResult } from './intent/machine.js';

interface Doc {
  status: string;
  title: string;
}

const DOC = asEntityId('doc-1');
const OTHER = asEntityId('doc-2');
const LIMITS = [undefined, 0, 1, 3];

const ack = (serverRevision: number): ServerResult<Doc> => ({
  kind: 'ack',
  serverRevision,
  rebaseSiblings: true,
});
const store = (historyLimit?: number, seeded = false): LocalStore<Doc> =>
  createLocalStore<Doc>({
    signalFactory: plainSignalFactory,
    ...(historyLimit !== undefined && { historyLimit }),
    ...(seeded && { base: { [DOC]: { value: { title: 'Draft', status: 'todo' }, revision: 1 } } }),
  });
const newest = (s: LocalStore<Doc>, id: EntityId = DOC): Doc | undefined =>
  s.projectionAt(id, s.stepCount())?.value;
const remove = (s: LocalStore<Doc>, id: EntityId = DOC): IntentId =>
  s.emit({
    auditLabel: 'doc.delete',
    change: {},
    entityId: id,
    entityTable: 'local',
    expectedRevision: s.project(id)?.revision ?? 1,
    id: asIntentId(crypto.randomUUID()),
    op: 'delete',
    createdAt: 0,
  });
const titles = (s: LocalStore<Doc>): Array<string | undefined> =>
  Array.from({ length: s.stepCount() + 1 }, (_, step) => s.projectionAt(DOC, step)?.value.title);

describe('an acknowledged step', () => {
  it.each(LIMITS)('shows its change when the ack repeats the held revision (limit %s)', (limit) => {
    const s = store(limit, true);
    s.applyServerResult(s.update(DOC, { title: 'Final' }), ack(1));
    expect(s.project(DOC)?.value).toEqual({ title: 'Final', status: 'todo' });
    expect(newest(s)).toEqual({ title: 'Final', status: 'todo' });
  });

  it('shows its change when the ack is older than the held revision, which stays', () => {
    const s = store(1, true);
    s.applyServerResult(s.update(DOC, { title: 'a' }), ack(5));
    s.applyServerResult(s.update(DOC, { title: 'b' }), ack(3));
    s.applyServerResult(s.update(DOC, { status: 'done' }), ack(3));
    expect(s.project(DOC)).toMatchObject({ value: { title: 'b', status: 'done' }, revision: 5 });
    expect(newest(s)).toEqual({ title: 'b', status: 'done' });
    // The steps that aged out keep the highest revision they reached.
    expect(s.projectionAt(DOC, 0)).toMatchObject({ value: { title: 'b' }, revision: 5 });
  });

  it('leaves the steps before it as they were until it ages out', () => {
    const s = store(2, true);
    s.applyServerResult(s.update(DOC, { title: 'a' }), ack(1));
    s.applyServerResult(s.update(DOC, { title: 'b' }), ack(1));
    expect(titles(s)).toEqual(['Draft', 'a', 'b']);
    s.applyServerResult(s.update(DOC, { title: 'c' }), ack(2));
    expect(titles(s)).toEqual(['a', 'b', 'c']);
  });

  it('reports the same value through project(logAt(step))', () => {
    const s = store(undefined, true);
    const id = s.update(DOC, { title: 'Final' });
    s.applyServerResult(id, ack(1));
    const log = s.logAt(1);
    expect(log.intents).toMatchObject([{ id, status: 'confirmed', change: { title: 'Final' } }]);
    expect(project(log, 'local', DOC)).toEqual(s.projectionAt(DOC, 1));
    expect(project(log, 'local', DOC)?.value.title).toBe('Final');
  });

  it('does not come back over a server row adopted after it', () => {
    const s = store(undefined, true);
    s.applyServerResult(s.update(DOC, { title: 'mine' }), ack(1));
    const refused = s.update(DOC, { status: 'open' });
    s.applyServerResult(refused, {
      kind: 'conflict',
      serverRevision: 1,
      serverValue: { title: 'theirs', status: 'done' },
    });
    s.adoptConflict(refused);
    expect(s.project(DOC)?.value).toEqual({ title: 'theirs', status: 'done' });
    expect(newest(s)).toEqual({ title: 'theirs', status: 'done' });
    // A write acknowledged after the adoption shows again, at the same revision.
    s.applyServerResult(s.update(DOC, { title: 'later' }), ack(1));
    expect(newest(s)).toEqual({ title: 'later', status: 'done' });
  });

  it('a conflict row the live base refuses as older stays out of the history too', () => {
    const s = store(undefined, true);
    const refused = s.update(DOC, { title: 'mine' });
    s.applyServerResult(refused, {
      kind: 'conflict',
      serverRevision: 5,
      serverValue: { title: 'theirs', status: 'done' },
    });
    s.applyServerResult(s.update(DOC, { status: 'later' }), ack(7));
    s.adoptConflict(refused);
    expect(s.project(DOC)?.value).toEqual({ title: 'Draft', status: 'later' });
    expect(newest(s)).toEqual({ title: 'Draft', status: 'later' });
  });
});

describe('a delete', () => {
  it.each(LIMITS)('hides its row at once, and returns it when refused (limit %s)', (limit) => {
    const s = store(limit, true);
    const refused = remove(s);
    expect(s.project(DOC)).toBeUndefined();
    expect(newest(s)).toBeUndefined();
    expect(() => s.update(DOC, { title: 'x' })).toThrow('a row that is being deleted');
    s.applyServerResult(refused, { kind: 'reject' });
    expect(s.log.rejects).toMatchObject([{ intentId: refused, op: 'delete' }]);
    expect(s.project(DOC)?.value.title).toBe('Draft');
    expect(newest(s)?.title).toBe('Draft');
  });

  it.each(LIMITS)('takes the row out of the store, which can be made again (limit %s)', (limit) => {
    const s = store(limit, true);
    s.applyServerResult(remove(s), ack(1));
    expect(s.log.base.size).toBe(0);
    expect(s.log.intents).toEqual([]);
    expect(newest(s)).toBeUndefined();

    const again = s.update(DOC, { title: 'Again', status: 'todo' });
    expect(s.log.intents).toMatchObject([{ id: again, op: 'create' }]);
    s.applyServerResult(again, ack(1));
    expect(s.project(DOC)?.value.title).toBe('Again');
    expect(newest(s)?.title).toBe('Again');
    if (limit === undefined) expect(titles(s)).toEqual(['Draft', undefined, 'Again']);
  });
});

describe('an edit queued behind a create', () => {
  const createAndEdit = (limit: number) => {
    const s = store(limit);
    const create = s.update(DOC, { title: 'New', status: 'todo' });
    const edit = s.update(DOC, { status: 'done' });
    return { create, edit, s };
  };

  it.each([0, 1])('stays in a full history while both are unsettled (limit %s)', (limit) => {
    const { create, edit, s } = createAndEdit(limit);
    expect(s.logAt(s.stepCount()).intents.map((it) => it.id)).toEqual([create, edit]);
    expect(newest(s)).toEqual({ title: 'New', status: 'done' });
  });

  it.each([0, 1])('survives the create’s ack, and the limit holds again (limit %s)', (limit) => {
    const { create, edit, s } = createAndEdit(limit);
    s.applyServerResult(create, ack(1));
    expect(s.logAt(s.stepCount()).intents.map((it) => it.id)).toEqual([edit]);
    expect(newest(s)).toEqual({ title: 'New', status: 'done' });
    s.applyServerResult(edit, ack(2));
    expect(s.stepCount()).toBe(limit);
    expect(newest(s)).toEqual({ title: 'New', status: 'done' });
  });

  it('goes with a refused create, and the limit holds again', () => {
    const { create, s } = createAndEdit(1);
    s.applyServerResult(create, { kind: 'reject' });
    expect(s.project(DOC)).toBeUndefined();
    expect(newest(s)).toBeUndefined();
    expect(s.stepCount()).toBeLessThanOrEqual(1);
  });

  it('gives way to the edit that supersedes it', () => {
    const { create, s } = createAndEdit(1);
    const later = s.update(DOC, { status: 'archived' });
    expect(s.logAt(s.stepCount()).intents.map((it) => it.id)).toEqual([create, later]);
    expect(newest(s)).toEqual({ title: 'New', status: 'archived' });
  });
});

describe('historyLimit', () => {
  it.each([Number.NaN, -1, 2.5])('refuses %d, which is no number of steps', (limit) => {
    expect(() => store(limit)).toThrow(RangeError);
    expect(() => store(limit)).toThrow(`historyLimit cannot be ${limit}`);
  });

  it('of Infinity keeps every step, as leaving it out does', () => {
    const s = store(Number.POSITIVE_INFINITY);
    for (let i = 1; i <= 5; i += 1) s.applyServerResult(s.update(DOC, { title: `${i}` }), ack(i));
    expect(s.stepCount()).toBe(5);
  });
});

describe('the newest step', () => {
  type Action =
    | { readonly doc: 0 | 1; readonly field: keyof Doc; readonly kind: 'update' }
    | { readonly doc: 0 | 1; readonly kind: 'delete' }
    | { readonly kind: 'ack'; readonly offset: number; readonly pick: number }
    | { readonly kind: 'reject'; readonly pick: number }
    | { readonly kind: 'retry'; readonly pick: number }
    | {
        readonly kind: 'conflict';
        readonly offset: number;
        readonly pick: number;
        readonly then: 'adopt' | 'clear' | 'keep';
      };
  const pick = fc.nat(5);
  const offset = fc.integer({ min: -2, max: 2 });
  const action: fc.Arbitrary<Action> = fc.oneof(
    {
      weight: 3,
      arbitrary: fc.record({
        kind: fc.constant('update' as const),
        doc: fc.constantFrom(0 as const, 1 as const),
        field: fc.constantFrom('status' as const, 'title' as const),
      }),
    },
    fc.record({
      kind: fc.constant('delete' as const),
      doc: fc.constantFrom(0 as const, 1 as const),
    }),
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('ack' as const), pick, offset }) },
    fc.record({ kind: fc.constantFrom('reject' as const, 'retry' as const), pick }),
    fc.record({
      kind: fc.constant('conflict' as const),
      pick,
      offset,
      then: fc.constantFrom('adopt' as const, 'clear' as const, 'keep' as const),
    })
  );

  const run = fc.tuple(
    fc.array(action, { maxLength: 30 }),
    fc.constantFrom(...LIMITS),
    fc.boolean()
  );

  /** Plays one generated run, checking the newest step after each action. Returns how many actions answered a write. */
  function play([actions, limit, seeded]: [Action[], number | undefined, boolean]): number {
    let answered = 0;
    const s = store(limit, seeded);
    actions.forEach((act, i) => {
      if (act.kind === 'update' || act.kind === 'delete') {
        const id = act.doc === 0 ? DOC : OTHER;
        const isShown = s.project(id) !== undefined;
        if (act.kind === 'delete') {
          if (isShown) remove(s, id);
        } else if (isShown) s.update(id, { [act.field]: `v${i}` });
        // No write goes to a row that a delete still hides.
        else if (!s.log.intents.some((it) => it.op === 'delete' && it.entityId === id)) {
          s.update(id, { title: `n${i}`, status: '' });
        }
      } else {
        const pending = s.log.intents.filter((it) => it.status === 'pending');
        const target = pending[act.pick % Math.max(pending.length, 1)];
        if (target === undefined) return;
        answered += 1;
        const held = s.log.base.get(rowKey('local', target.entityId))?.revision ?? 0;
        answer(s, target.id, act, held, i);
      }
      for (const id of [DOC, OTHER]) {
        expect(newest(s, id)).toEqual(s.project(id)?.value);
      }
    });
    return answered;
  }

  it('reads the live field values after any run of writes and answers, at any limit', () => {
    fc.assert(
      fc.property(run, (generated) => {
        play(generated);
      }),
      { numRuns: 500 }
    );
  });

  // The property above proves nothing when the generator rarely answers a write. The count differs
  // from one random sample to the next, so it is taken from a fixed one.
  it('answers writes in what the property generates', () => {
    const sample = fc.sample(run, { numRuns: 500, seed: 648 });
    const answered = sample.reduce((total, generated) => total + play(generated), 0);
    expect(answered).toBeGreaterThan(400); // this sample answers 559
  });

  function answer(
    s: LocalStore<Doc>,
    id: IntentId,
    act: Exclude<Action, { kind: 'delete' | 'update' }>,
    held: number,
    i: number
  ): void {
    if (act.kind === 'ack') s.applyServerResult(id, ack(Math.max(held + act.offset, 1)));
    else if (act.kind === 'reject') s.applyServerResult(id, { kind: 'reject' });
    else if (act.kind === 'retry') s.applyServerResult(id, { kind: 'retry', retryAfterMs: 0 });
    else {
      s.applyServerResult(id, {
        kind: 'conflict',
        serverRevision: Math.max(held + act.offset, 1),
        serverValue: { title: `s${i}`, status: `s${i}` },
      });
      if (act.then === 'adopt') s.adoptConflict(id);
      if (act.then === 'clear') s.clearConflict(id);
    }
  }
});
