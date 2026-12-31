// @vitest-environment happy-dom
// `conflictNotice()` over a `createLocalStore`, as an application joins the two: the demo's own store has
// no conflicts, since its fake server only accepts or refuses.
import { asEntityId, type IntentId } from '@statebloom/core';
import { createLocalStore, listConflicts } from '@statebloom/store';
import { conflictNotice } from '@statebloom/ui/conflict-notice';
import { effect, render, signal } from '@statebloom/view';
import { afterEach, expect, it, vi } from 'vitest';
import type { Todo } from './todo.js';

const TODO = asEntityId('todo-1');
let stop = (): void => {};
afterEach(() => {
  stop();
  document.body.replaceChildren();
});

function mountApp() {
  const store = createLocalStore<Todo>({
    base: { [TODO]: { revision: 1, value: { done: false, title: 'Write' } } },
    signalFactory: signal,
  });
  const container = document.createElement('div');
  document.body.append(container);
  stop = effect(() => {
    render(
      conflictNotice({
        conflicts: listConflicts(store.log),
        keepMine: (c) => store.update(c.entityId, c.change, { expectedRevision: c.serverRevision }),
        store,
      }),
      container
    );
  });
  return {
    /** The server's answer to `id`: somebody else has renamed the todo. */
    conflict: (id: IntentId, title: string, serverRevision: number) =>
      store.applyServerResult(id, {
        serverRevision,
        serverValue: { done: false, title },
        kind: 'conflict',
      }),
    listed: () =>
      [...container.querySelectorAll('dd')].map((it) =>
        it.textContent.replaceAll(/\s+/g, ' ').trim()
      ),
    press: (name: string) =>
      [...container.querySelectorAll('button')]
        .find((it) => it.textContent.trim() === name)!
        .click(),
    store,
  };
}

it("Keep mine writes the change once at the server's revision; a second conflict is a new one", async () => {
  const { conflict, listed, press, store } = mountApp();
  conflict(store.update(TODO, { title: 'Mine' }), 'Theirs', 4);
  expect(listed()).toEqual(['Yours: Mine', 'On the server: Theirs']);
  const first = store.log.conflicts[0]?.intentId;

  press('Keep mine');
  await vi.waitFor(() => expect(listed()).toEqual([]));
  expect(store.log.intents).toMatchObject([{ change: { title: 'Mine' }, expectedRevision: 4 }]);
  expect(store.project(TODO)?.value.title).toBe('Mine');

  conflict(store.log.intents[0]!.id, 'Theirs again', 5);
  expect(listed()).toEqual(['Yours: Mine', 'On the server: Theirs again']);
  expect(store.log.conflicts).toHaveLength(1);
  expect(store.log.conflicts[0]?.intentId).not.toBe(first);
});

it("Use theirs takes the server's row and writes nothing", async () => {
  const { conflict, listed, press, store } = mountApp();
  conflict(store.update(TODO, { title: 'Mine' }), 'Theirs', 4);
  press('Use theirs');
  await vi.waitFor(() => expect(listed()).toEqual([]));
  expect(store.log.intents).toEqual([]);
  expect(store.project(TODO)).toMatchObject({ revision: 4, value: { title: 'Theirs' } });
});
