// The states of a write whose attempts fail, and the lists made of them. How a flush drives them is in
// `coordinator.retry.test.ts`.
import { describe, expect, it } from 'vitest';
import { asEntityId, asIntentId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import { createRetries } from './retries.js';

const write = (id: string): Intent<{ title: string }> => ({
  auditLabel: 'task.title.update',
  change: { title: id },
  entityId: asEntityId(id),
  entityTable: 'tasks',
  expectedRevision: 1,
  id: asIntentId(id),
  op: 'update',
  status: 'queued',
  ts: 1,
});
const COUNTS = { at: 100, cap: 2, counts: true };
const OUTAGE = { ...COUNTS, counts: false };
const ids = (list: ReadonlyArray<{ intentId: string }>) => list.map((it) => it.intentId);

describe('the retry states', () => {
  it('keep a write off the lists and unsent from its verdict until its flush has ended', () => {
    const retries = createRetries<{ title: string }>();
    const a = write('a');
    retries.verdict(a.id);
    expect(retries.dueAt(a.id)).toBe(Number.POSITIVE_INFINITY);
    expect(retries.retrying()).toEqual([]);

    retries.fail(a, 50, OUTAGE);
    expect(retries.dueAt(a.id)).toBe(150);
    expect(retries.retrying()).toMatchObject([{ attempt: 1, intentId: 'a' }]);

    // Listed now, it stays so while it is sent again and gets another verdict.
    const listed = retries.retrying();
    retries.sent(a.id);
    expect(retries.dueAt(a.id)).toBe(0);
    retries.verdict(a.id);
    expect(retries.retrying()).toBe(listed);
  });

  it('remember the attempts that counted while a throw keeps the write off the lists', () => {
    const retries = createRetries<{ title: string }>();
    const a = write('a');
    retries.fail(a, undefined, COUNTS);
    expect(retries.fail(a, undefined, OUTAGE)).toBe(true);
    expect(retries.retrying()).toEqual([]);
    expect(retries.fail(a, undefined, OUTAGE)).toBe(false);

    retries.fail(a, undefined, COUNTS);
    expect(retries.unanswered()).toMatchObject([{ intentId: 'a', reason: 'unanswered' }]);
    expect(retries.isUnanswered(a.id)).toBe(true);

    // Forgotten, as when the user sends it again, it starts from no attempts.
    retries.forget(a.id);
    retries.fail(a, undefined, COUNTS);
    expect(retries.retrying()).toMatchObject([{ attempt: 1, intentId: 'a' }]);
  });

  it('list each write in the order it got on the list', () => {
    const retries = createRetries<{ title: string }>();
    const [a, b, c] = [write('a'), write('b'), write('c')];
    for (const it of [a, b, c]) retries.fail(it, 50, OUTAGE);
    retries.fail(a, 50, COUNTS); // keeps its place
    expect(ids(retries.retrying())).toEqual(['a', 'b', 'c']);
    retries.fail(b, undefined, OUTAGE); // off the list, then on it again
    retries.fail(b, 50, OUTAGE);
    expect(ids(retries.retrying())).toEqual(['a', 'c', 'b']);

    retries.fail(c, 50, { ...COUNTS, cap: 1 });
    retries.fail(a, 50, COUNTS);
    expect(ids(retries.unanswered())).toEqual(['c', 'a']);
    expect(retries.retryingCount).toBe(1);
  });
});
