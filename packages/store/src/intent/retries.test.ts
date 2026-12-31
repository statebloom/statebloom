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
  createdAt: 1,
});
const COUNTS = { at: 100, cap: 2, decided: true, decisions: 1 };
const OUTAGE = { ...COUNTS, decided: false };
/** An attempt answered with a `retry` verdict of a 50 ms delay, and one that threw. */
const shed = (it: Intent<{ title: string }>) => ({ it, rateLimited: false, retryAfterMs: 50 });
const threw = (it: Intent<{ title: string }>) => ({ ...shed(it), retryAfterMs: undefined });
const ids = (list: ReadonlyArray<{ intentId: string }>) => list.map((it) => it.intentId);

describe('the retry states', () => {
  it('keep a write off the lists and unsent from its verdict until its flush has ended', () => {
    const retries = createRetries<{ title: string }>();
    const a = write('a');
    retries.verdict(a.id);
    expect(retries.dueAt(a.id)).toBe(Number.POSITIVE_INFINITY);
    expect(retries.retrying()).toEqual([]);

    retries.fail(shed(a), OUTAGE);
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
    retries.fail(threw(a), COUNTS);
    expect(retries.fail(threw(a), OUTAGE)).toBe(true);
    expect(retries.retrying()).toEqual([]);
    expect(retries.fail(threw(a), OUTAGE)).toBe(false);

    retries.fail(threw(a), COUNTS);
    expect(retries.unanswered()).toMatchObject([{ intentId: 'a', reason: 'unanswered' }]);
    expect(retries.isUnanswered(a.id)).toBe(true);

    // Forgotten, as when the user sends it again, it starts from no attempts.
    retries.forget(a.id);
    retries.fail(threw(a), COUNTS);
    expect(retries.retrying()).toMatchObject([{ attempt: 1, intentId: 'a' }]);
  });

  it('count a verdict for a decision of another flush, once, and never a throw or a rate limit', () => {
    const retries = createRetries<{ title: string }>();
    const [a, b, c] = [write('a'), write('b'), write('c')];
    const after = (decisions: number) => ({ ...OUTAGE, decisions });
    const attempts = [shed(a), threw(b), { ...shed(c), rateLimited: true }];
    // The first attempt has none before it, so what the server decided earlier says nothing.
    for (const it of attempts) retries.fail(it, after(5));
    for (const it of attempts) retries.fail(it, after(6)); // a counts
    for (const it of attempts) retries.fail(it, after(6));
    expect(retries.unanswered()).toEqual([]);
    for (const it of attempts) retries.fail(it, after(7)); // a counts
    expect(ids(retries.unanswered())).toEqual(['a']);
    expect(ids(retries.retrying())).toEqual(['c']);
  });

  it('list each write in the order it got on the list', () => {
    const retries = createRetries<{ title: string }>();
    const [a, b, c] = [write('a'), write('b'), write('c')];
    for (const it of [a, b, c]) retries.fail(shed(it), OUTAGE);
    retries.fail(shed(a), COUNTS); // keeps its place
    expect(ids(retries.retrying())).toEqual(['a', 'b', 'c']);
    retries.fail(threw(b), OUTAGE); // off the list, then on it again
    retries.fail(shed(b), OUTAGE);
    expect(ids(retries.retrying())).toEqual(['a', 'c', 'b']);

    retries.fail(shed(c), { ...COUNTS, cap: 1 });
    retries.fail(shed(a), COUNTS);
    expect(ids(retries.unanswered())).toEqual(['c', 'a']);
    expect(retries.retryingCount).toBe(1);
  });
});
