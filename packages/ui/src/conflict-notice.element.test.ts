// conflictNotice() and <sb-conflict-notice> in real engines: what is listed, what each button does and in
// which order, what is announced, and where a keyboard user's focus goes.
import './test-setup.js';
import { html, render } from '@statebloom/view';
import type * as Announcer from '@statebloom/view/announcer';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  conflictNotice,
  defineConflictNotice,
  type ConflictNoticeConflict,
  type ConflictNoticeOptions,
  type ConflictNoticeStore,
} from './conflict-notice.js';
import { mountElement } from './elements.test.support.js';

const { announce } = vi.hoisted(() => ({ announce: vi.fn() }));
vi.mock('@statebloom/view/announcer', async (importOriginal) => ({
  ...(await importOriginal<typeof Announcer>()),
  announce,
}));

interface TaskConflict extends ConflictNoticeConflict {
  readonly task: string;
}

beforeAll(() => defineConflictNotice());
beforeEach(() => void announce.mockClear());
afterEach(() => document.body.replaceChildren());

const conflict = (
  intentId: string,
  fields: ConflictNoticeConflict['fields'] = []
): TaskConflict => ({
  fields,
  intentId,
  task: `Task ${intentId}`,
});
const title = { attempted: 'Mine', current: 'Theirs', field: 'title' };

/** An application that holds its conflicts and renders the notice again whenever they change. */
function mountApp(
  initial: readonly TaskConflict[],
  extra: Partial<ConflictNoticeOptions<TaskConflict>> = {}
) {
  let conflicts = initial;
  const calls: string[] = [];
  const container = document.createElement('div');
  document.body.append(container);
  const rerender = (): void => {
    render(
      conflictNotice({
        conflicts,
        keepMine: ({ intentId }) => void calls.push(`write ${intentId}`),
        store: {
          flush: () => void calls.push('flush'),
          resolveConflict: settle,
        },
        ...extra,
      }),
      container
    );
  };
  function settle(id: string): void {
    calls.push(`resolve ${id}`);
    conflicts = conflicts.filter((it) => it.intentId !== id);
    rerender();
  }
  rerender();
  const item = (id: string) => container.querySelector<HTMLElement>(`[data-conflict-id="${id}"]`);
  return {
    add(added: TaskConflict): void {
      conflicts = [...conflicts, added];
      rerender();
    },
    button: (id: string, name: string): HTMLButtonElement =>
      [...item(id)!.querySelectorAll('button')].find((it) => it.textContent.trim() === name)!,
    calls,
    container,
    item,
    settle,
  };
}

const lines = (item: HTMLElement | null): string[] =>
  [...item!.querySelectorAll('dt, dd')].map((it) => it.textContent.replaceAll(/\s+/g, ' ').trim());

describe('what conflictNotice() lists', () => {
  it('shows each field with whose value is which, in the words of the application', () => {
    const app = mountApp(
      [conflict('a', [title, { attempted: 0, current: ['x', 'y'], field: 'due' }]), conflict('b')],
      {
        describe: ({ task }) => `${task} was changed.`,
        fieldLabel: (field, { task }) => `${field} of ${task}`,
        formatValue: (value, field, { intentId }) =>
          field === 'due' && intentId === 'a' && typeof value === 'number'
            ? html`<time>${new Date(value).toISOString().slice(0, 10)}</time>`
            : `${String(value)} (${field}, ${intentId})`,
      }
    );
    expect(app.item('a')!.querySelector('p')!.textContent.trim()).toBe('Task a was changed.');
    expect(lines(app.item('a'))).toEqual([
      'title of Task a',
      'Yours: Mine (title, a)',
      'On the server: Theirs (title, a)',
      'due of Task a',
      'Yours: 1970-01-01',
      'On the server: x,y (due, a)',
    ]);
    expect(app.item('b')!.querySelector('dl')).toBeNull();
  });

  it('says that the user deleted what the server changed, unless describe says otherwise', () => {
    const app = mountApp([{ ...conflict('a'), op: 'delete' }]);
    expect(app.item('a')!.textContent).toContain('You deleted this');

    const described = mountApp([{ ...conflict('b'), op: 'delete' }], {
      describe: ({ task }) => `${task} is gone.`,
    });
    expect(described.item('b')!.textContent).toContain('Task b is gone.');
    expect(described.item('b')!.textContent).not.toContain('You deleted this');
  });

  it('shows text, numbers and booleans by itself, and says when there is no value', () => {
    const app = mountApp([
      conflict('a', [
        { attempted: 0, current: false, field: 'n' },
        { attempted: '', current: undefined, field: 'e' },
        { attempted: { a: 1 }, current: null, field: 'o' },
      ]),
    ]);
    expect(lines(app.item('a'))).toEqual([
      'n',
      'Yours: 0',
      'On the server: false',
      'e',
      'Yours: empty',
      'On the server: empty',
      'o',
      'Yours: {"a":1}',
      'On the server: empty',
    ]);
  });

  it('describes each button by the conflict it belongs to', () => {
    const app = mountApp([conflict('a')], { describe: ({ task }) => task });
    const id = app.button('a', 'Use theirs').getAttribute('aria-describedby')!;
    expect(document.getElementById(id)!.textContent.trim()).toBe('Task a');
  });
});

describe('what the buttons do', () => {
  it('Keep mine clears the conflict only once the write is stored, then sends it', async () => {
    const stored = Promise.withResolvers<void>();
    const app = mountApp([conflict('a')], { keepMine: () => stored.promise });
    await userEvent.click(app.button('a', 'Keep mine'));
    await userEvent.click(app.button('a', 'Keep mine')); // it is running already
    expect(app.calls).toEqual([]);
    expect(app.item('a')).not.toBeNull();
    stored.resolve();
    await vi.waitFor(() => expect(app.calls).toEqual(['resolve a', 'flush']));
    expect(app.item('a')).toBeNull();
  });

  it('Keep mine leaves the conflict listed when the write was not stored', async () => {
    const failed = vi.fn((event: PromiseRejectionEvent) => event.preventDefault());
    globalThis.addEventListener('unhandledrejection', failed);
    const keepMine = vi.fn(() => Promise.reject(new Error('not stored')));
    const app = mountApp([conflict('a')], { keepMine });
    await userEvent.click(app.button('a', 'Keep mine'));
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
    globalThis.removeEventListener('unhandledrejection', failed);
    expect(app.calls).toEqual([]);
    expect(app.item('a')).not.toBeNull();
  });

  it('Use theirs writes nothing', async () => {
    const app = mountApp([conflict('a')]);
    await userEvent.click(app.button('a', 'Use theirs'));
    await vi.waitFor(() => expect(app.calls).toEqual(['resolve a']));
  });

  it('tells a local store which of the two versions it keeps', async () => {
    const calls: string[] = [];
    const store: ConflictNoticeStore = {
      adoptConflict: (id) => void calls.push(`adopt ${id}`),
      clearConflict: (id) => void calls.push(`clear ${id}`),
    };
    const app = mountApp([conflict('a'), conflict('b')], { store });
    await userEvent.click(app.button('a', 'Keep mine'));
    await userEvent.click(app.button('b', 'Use theirs'));
    await vi.waitFor(() => expect(calls).toEqual(['clear a', 'adopt b']));
  });
});

describe('announcements and focus', () => {
  it('announces a conflict once, and not again when another is settled', () => {
    const app = mountApp([conflict('a'), conflict('b')]);
    expect(announce).toHaveBeenCalledExactlyOnceWith('2 changes conflict with a newer version.');
    app.settle('a');
    expect(announce).toHaveBeenCalledOnce();
    // The change written again lost once more: another write, so another conflict.
    app.add(conflict('a again'));
    expect(announce).toHaveBeenCalledTimes(2);
    expect(announce).toHaveBeenLastCalledWith('A change conflicts with a newer version.');
  });

  it('moves the focus to the next conflict, then to where the change came from', async () => {
    const origin = document.createElement('button');
    origin.textContent = 'Edit';
    document.body.append(origin);
    const app = mountApp([conflict('a'), conflict('b')], { returnFocus: () => origin });
    app.button('a', 'Keep mine').focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(document.activeElement).toBe(app.item('b')));
    app.button('b', 'Use theirs').focus();
    await userEvent.keyboard(' ');
    await vi.waitFor(() => expect(document.activeElement).toBe(origin));
  });

  it.each(['keep', 'remove'] as const)(
    'returns focus from the element once nothing is listed (the host chose to %s it)',
    async (whenEmpty) => {
      const origin = document.createElement('button');
      origin.textContent = 'Edit';
      document.body.append(origin);
      const element = mountElement('sb-conflict-notice', {
        conflicts: [conflict('a', [title])],
        keepMine: () => {},
        returnFocus: () => origin,
        store: {
          resolveConflict: () => {
            if (whenEmpty === 'remove') element.remove();
            else element.conflicts = [];
          },
        },
      });
      const [, theirs] = element.querySelectorAll('button');
      await userEvent.click(theirs!);
      await vi.waitFor(() => expect(document.activeElement).toBe(origin));
    }
  );
});
