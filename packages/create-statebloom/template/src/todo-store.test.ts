// The kernel-lite todo example: create + update through `createLocalStore`, signals-reactive
// projections with `@statebloom/view`'s real `signal`/`computed`, and time-travel over the intent
// log. The last two tests answer more writes as a server would: one with `store.applyServerResult`, and one with
// a scripted submit port from `@statebloom/testing`.
// The docs site's Data store and Testing guides print the code between the docgen-example markers.
import { listConflicts } from '@statebloom/store';
import { scriptedSubmitPort, storeSettled } from '@statebloom/testing';
import { describe, expect, it } from 'vitest';
import { createTodoStore, type Todo } from './todo-store.js';

describe('kernel-lite todo example', () => {
  it('creates then updates the todo, and the derived reads reflect the latest projection', () => {
    const { title, done } = createTodoStore();
    expect(title()).toBe('Write the docs');
    expect(done()).toBe(true);
  });

  // docgen-example:start reactive
  it('is signals-reactive: a computed over the projection re-runs on the next update', () => {
    const { store, todo, done } = createTodoStore();
    expect(done()).toBe(true); // memoize the current value
    store.update(todo, { title: 'Write the docs', done: false }); // dispatch a new intent
    expect(done()).toBe(false); // the computed re-derived without any manual re-subscription
  });
  // docgen-example:end reactive

  it('time-travels: an earlier step projects the pre-update value', () => {
    const { store, todo } = createTodoStore();
    // Two updates were applied in createTodoStore → step 1 is just after the create.
    expect(store.stepCount()).toBe(2);
    expect(store.projectionAt(todo, 1)?.value.done).toBe(false);
    expect(store.projectionAt(todo, 2)?.value.done).toBe(true);
  });

  // docgen-example:start conflict
  it('surfaces a conflict: the write stops showing and is kept for the user to decide', () => {
    const { store, todo, title, done } = createTodoStore();
    // The user marks the todo as not done. It shows at once, before any answer.
    const reopen = store.update(todo, { title: 'Write the docs', done: false });
    expect(done()).toBe(false);

    // Someone else renamed the todo first (revision 3), so the server refuses the stale write.
    store.applyServerResult(reopen, {
      type: 'conflict',
      serverRevision: 3,
      serverValue: { title: 'Write the guide', done: true },
    });

    // The projection is back to the last acknowledged row: the refused write no longer shows.
    expect(title()).toBe('Write the docs');
    expect(done()).toBe(true);
    // The conflict is recorded with the fields that differ from the server's row.
    const [conflict] = listConflicts(store.log);
    expect(conflict?.revisionGap).toBe(1);
    expect(conflict?.fields).toEqual([
      { field: 'title', attempted: 'Write the docs', current: 'Write the guide' },
      { field: 'done', attempted: false, current: true },
    ]);
  });
  // docgen-example:end conflict

  // docgen-example:start scripted-server
  it('shows a write at once, through a retry, until a newer row of the server wins', async () => {
    const { store, todo, title } = createTodoStore();
    const server = scriptedSubmitPort<Todo>(
      { type: 'retry', retryAfterMs: 10 }, // the server is busy
      { type: 'ack', serverRevision: 3, rebaseSiblings: true },
      { type: 'conflict', serverRevision: 5, serverValue: { title: 'Their title', done: true } }
    );
    const stop = server.serve(store);

    store.update(todo, { title: 'My title' });
    expect(title()).toBe('My title'); // before any answer
    await storeSettled(store);
    expect(title()).toBe('My title');
    expect(server.submitted).toHaveLength(2); // the same write twice

    store.update(todo, { title: 'My next title' });
    expect(title()).toBe('My next title');
    await storeSettled(store);
    expect(title()).toBe('My title'); // the write that lost no longer shows
    expect(store.log.conflicts).toHaveLength(1);
    stop();
  });
  // docgen-example:end scripted-server
});
