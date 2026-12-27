// rejectNotice: every write that did not go through is listed in the application's words, Retry and
// Discard call the right store methods in the right order, a new reject is announced once, and focus
// lands on the next notice when one is resolved.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Announcer from '@statebloom/view/announcer';
import { render } from '@statebloom/view';
import { rejectNotice, type RejectNoticeOptions, type RejectNoticeStore } from './reject-notice.js';

const { announce } = vi.hoisted(() => ({ announce: vi.fn() }));
vi.mock('@statebloom/view/announcer', async (importOriginal) => ({
  ...(await importOriginal<typeof Announcer>()),
  announce,
}));

interface TodoReject {
  readonly auditLabel: string;
  readonly change: { readonly done?: boolean; readonly title?: string };
  readonly entityId: string;
  readonly intentId: string;
  readonly reason?: 'refused' | 'unanswered';
}

const refused = (intentId: string, change: TodoReject['change']): TodoReject => ({
  auditLabel: 'todo.done.update',
  change,
  entityId: 'todo-1',
  intentId,
});

/** An application holding its rejects and re-rendering the notice whenever they change. */
function mountApp(
  initial: readonly TodoReject[],
  extra: Partial<RejectNoticeOptions<TodoReject>> = {}
) {
  let rejects = [...initial];
  const calls: string[] = [];
  const container = document.createElement('div');
  document.body.append(container);
  const drop = (id: string): void => {
    rejects = rejects.filter((reject) => reject.intentId !== id);
    rerender();
  };
  const store: Required<RejectNoticeStore> = {
    acknowledgeReject: vi.fn((id: string) => {
      calls.push(`acknowledge ${id}`);
      drop(id);
    }),
    discardUnanswered: vi.fn((id: string) => {
      calls.push(`discard ${id}`);
      drop(id);
    }),
    flush: vi.fn(() => {
      calls.push('flush');
    }),
    retryUnanswered: vi.fn((id: string) => {
      calls.push(`retry ${id}`);
      drop(id);
    }),
  };
  const reapply = vi.fn((reject: TodoReject) => {
    calls.push(`reapply ${JSON.stringify(reject.change)}`);
  });
  function rerender(): void {
    render(rejectNotice({ rejects, reapply, store, testId: 'notice', ...extra }), container);
  }
  rerender();
  return {
    add(reject: TodoReject): void {
      rejects = [...rejects, reject];
      rerender();
    },
    calls,
    container,
    item: (id: string) => container.querySelector<HTMLElement>(`[data-reject-id="${id}"]`),
    items: () => [...container.querySelectorAll<HTMLElement>('[data-reject-id]')],
    reapply,
    rerender,
    store,
  };
}

function buttonIn(item: HTMLElement | null, name: string): HTMLButtonElement {
  const found = [...(item?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent?.trim() === name
  );
  if (!found) throw new Error(`no "${name}" button`);
  return found;
}

/** Drains the microtasks of the async action and of the focus move after the next render: a task
 * boundary, not a wait for a duration. */
const settle = () => new Promise<void>((done) => setTimeout(done, 0));

beforeEach(() => {
  announce.mockClear();
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('rejectNotice: what is listed', () => {
  it('lists every reject, not only the latest, in the order given', () => {
    const app = mountApp([
      refused('a', { done: true }),
      refused('b', { title: 'Ship' }),
      { ...refused('c', { done: false }), reason: 'unanswered' },
    ]);
    expect(app.items().map((item) => item.dataset.rejectId)).toEqual(['a', 'b', 'c']);
    expect(app.container.querySelector('ul')?.getAttribute('aria-label')).toBe('Changes not saved');
  });

  it('shows generic human copy, never the developer audit label, by default', () => {
    const app = mountApp([refused('a', { done: true })]);
    const text = app.container.textContent ?? '';
    expect(text).not.toContain('todo.done.update');
    expect(text).toContain('A change was not saved. The server refused it.');
  });

  it("uses the application's describe() and messages for the copy", () => {
    const app = mountApp([refused('a', { done: true })], {
      describe: (reject) => `Marking the todo ${reject.change.done ? 'done' : 'not done'} failed.`,
      messages: { discard: 'Verwerfen', retry: 'Erneut versuchen' },
    });
    const item = app.item('a');
    expect(item?.textContent).toContain('Marking the todo done failed.');
    expect(buttonIn(item, 'Erneut versuchen')).toBeDefined();
    expect(buttonIn(item, 'Verwerfen')).toBeDefined();
  });

  it('gives each button the notice text as its description', () => {
    const app = mountApp([refused('a', { done: true })]);
    const retry = buttonIn(app.item('a'), 'Retry');
    const describedBy = retry.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(describedBy)?.textContent?.trim()).toBe(
      'A change was not saved. The server refused it.'
    );
  });
});

describe('rejectNotice: actions', () => {
  it('Retry re-applies the change, then acknowledges the reject, then flushes', async () => {
    const reject = refused('a', { done: true });
    const app = mountApp([reject]);
    buttonIn(app.item('a'), 'Retry').click();
    await settle();
    expect(app.reapply).toHaveBeenCalledWith(reject);
    expect(app.calls).toEqual(['reapply {"done":true}', 'acknowledge a', 'flush']);
    expect(app.item('a')).toBeNull();
  });

  it('Retry acknowledges only after the re-applied write is stored', async () => {
    const stored = Promise.withResolvers<void>();
    const app = mountApp([refused('a', { done: true })], { reapply: () => stored.promise });
    buttonIn(app.item('a'), 'Retry').click();
    await settle();
    expect(app.store.acknowledgeReject).not.toHaveBeenCalled();
    stored.resolve();
    await settle();
    expect(app.store.acknowledgeReject).toHaveBeenCalledWith('a');
  });

  it('Discard acknowledges the reject and does not re-apply it', async () => {
    const app = mountApp([refused('a', { done: true })]);
    buttonIn(app.item('a'), 'Discard').click();
    await settle();
    expect(app.calls).toEqual(['acknowledge a']);
    expect(app.reapply).not.toHaveBeenCalled();
  });

  it('maps an unanswered write to retryUnanswered and discardUnanswered', async () => {
    const app = mountApp([
      { ...refused('u1', { done: true }), reason: 'unanswered' },
      { ...refused('u2', { done: true }), reason: 'unanswered' },
    ]);
    buttonIn(app.item('u1'), 'Retry').click();
    await settle();
    buttonIn(app.item('u2'), 'Discard').click();
    await settle();
    expect(app.calls).toEqual(['retry u1', 'flush', 'discard u2']);
    expect(app.store.acknowledgeReject).not.toHaveBeenCalled();
    expect(app.reapply).not.toHaveBeenCalled();
  });

  it('runs an action once when activated again while it is running', async () => {
    // Its own id: the write never finishes, so it stays in flight for the rest of the file.
    const reapply = vi.fn(() => Promise.withResolvers<void>().promise);
    const app = mountApp([refused('stuck', { done: true })], { reapply });
    const retry = buttonIn(app.item('stuck'), 'Retry');
    retry.click();
    retry.click();
    await settle();
    expect(reapply).toHaveBeenCalledOnce();
  });

  it('refuses an unanswered write when the store cannot retry or discard it', () => {
    const container = document.createElement('div');
    expect(() =>
      render(
        rejectNotice({
          rejects: [{ intentId: 'u', reason: 'unanswered' }],
          reapply: () => undefined,
          store: { acknowledgeReject: () => undefined },
        }),
        container
      )
    ).toThrow(/retryUnanswered/);
  });
});

describe('rejectNotice: announcements', () => {
  it('announces a new reject politely, once, and not again on a re-render', () => {
    const app = mountApp([]);
    expect(announce).not.toHaveBeenCalled();
    app.add(refused('a', { done: true }));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith('A change was not saved.');
    app.rerender();
    expect(announce).toHaveBeenCalledTimes(1);
    app.add(refused('b', { done: false }));
    expect(announce).toHaveBeenCalledTimes(2);
  });

  it('announces the rejects already listed when the notice is first rendered', () => {
    mountApp([refused('a', { done: true }), refused('b', { done: false })]);
    expect(announce).toHaveBeenCalledExactlyOnceWith('2 changes were not saved.');
  });

  it('is not a live region itself, so nothing is spoken twice', () => {
    const app = mountApp([refused('a', { done: true })]);
    expect(app.container.querySelector('[role="status"], [role="alert"], [aria-live]')).toBeNull();
  });
});

describe('rejectNotice: focus', () => {
  it('moves focus to the next notice when one is resolved', async () => {
    const app = mountApp([refused('a', { done: true }), refused('b', { done: false })]);
    const retry = buttonIn(app.item('a'), 'Retry');
    retry.focus();
    retry.click();
    await settle();
    expect(document.activeElement).toBe(app.item('b'));
  });

  it('moves focus to the previous notice when the last one is resolved', async () => {
    const app = mountApp([refused('a', { done: true }), refused('b', { done: false })]);
    const discard = buttonIn(app.item('b'), 'Discard');
    discard.focus();
    discard.click();
    await settle();
    expect(document.activeElement).toBe(app.item('a'));
  });

  it('returns focus to returnFocus() when the only notice is resolved', async () => {
    const origin = document.createElement('button');
    document.body.append(origin);
    const app = mountApp([refused('a', { done: true })], { returnFocus: () => origin });
    const discard = buttonIn(app.item('a'), 'Discard');
    discard.focus();
    discard.click();
    await settle();
    expect(document.activeElement).toBe(origin);
  });

  it('keeps focus where the notice was when there is no returnFocus', async () => {
    const app = mountApp([refused('a', { done: true })]);
    const discard = buttonIn(app.item('a'), 'Discard');
    discard.focus();
    discard.click();
    await settle();
    expect(document.activeElement).toBe(app.container.querySelector('[data-sb-reject-notice]'));
  });

  it('leaves focus alone when the user moved it elsewhere while the action ran', async () => {
    const stored = Promise.withResolvers<void>();
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    const app = mountApp([refused('a', { done: true }), refused('b', { done: false })], {
      reapply: () => stored.promise,
    });
    const retry = buttonIn(app.item('a'), 'Retry');
    retry.focus();
    retry.click();
    elsewhere.focus();
    stored.resolve();
    await settle();
    expect(app.item('a')).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });
});
