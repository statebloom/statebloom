// "Time-travel your todo app in ~20 lines" — the runnable pitch for StateBloom's kernel-lite tier.
// It adopts `createLocalStore` (an in-memory intent log, zero sync/Postgres/worker) and injects
// `@statebloom/view`'s real `signal`, so the projection is genuinely signals-reactive: a `computed`
// over `store.project(id)` re-runs on every `update`, with no manual subscription wiring. Time-travel
// (`projectionAt`) is free — the same append-only log a devtools panel could step through.
//
// It behaves exactly like StateBloom's own kernel-lite example, `examples/devtools-demo`'s
// `local-store-todo.ts`.
//
// The `Todo` entity type lives here, in the app, not the kernel (the store is generic over `V`).
// The docs site's Data store guide prints the code between the docgen-example markers.
// docgen-example:start todo-store
import { asEntityId, type EntityId } from '@statebloom/core';
import { createLocalStore, type LocalStore } from '@statebloom/store';
import { computed, signal, type Computed } from '@statebloom/view';

/** A todo's overlayable value. Lives in the app, not the kernel (the store is generic over `V`). */
export interface Todo {
  readonly done: boolean;
  readonly title: string;
}

export interface TodoStore {
  /** The reactive, memoized done-flag — re-derives whenever an `update` changes the projection. */
  readonly done: Computed<boolean>;
  readonly store: LocalStore<Todo>;
  /** The reactive, memoized title — re-derives whenever an `update` changes the projection. */
  readonly title: Computed<string>;
  readonly todo: EntityId;
}

/** Build the demo todo store: create + update via `createLocalStore`, with signals-reactive reads. */
export function createTodoStore(): TodoStore {
  // `signalFactory` is required. With `signal`, `store.project(...)` reads are tracked, so the
  // `computed`s below re-run on every `update`. Pass `plainSignalFactory` instead for a store you
  // read through `store.subscribe`; a `computed` over that store never re-runs.
  const store = createLocalStore<Todo>({ signalFactory: signal });
  const todo = asEntityId('todo-write-docs');

  // Each `update` is an optimistic write: `project` shows it at once, over the earlier writes. The
  // first write to an id the store has no row for is the create.
  const create = store.update(todo, { title: 'Write the docs', done: false }); // auto id/ts
  // There is no server here, so the app answers its own writes with `applyServerResult`, as a server would.
  // A write that nothing answers stays in `store.log` for good, and the log grows with the session.
  store.applyServerResult(create, { type: 'ack', serverRevision: 1, rebaseSiblings: true });
  const markDone = store.update(todo, { title: 'Write the docs', done: true });
  store.applyServerResult(markDone, { type: 'ack', serverRevision: 2, rebaseSiblings: true });

  const title = computed(() => store.project(todo)?.value.title ?? '(none)');
  const done = computed(() => store.project(todo)?.value.done ?? false);

  return { store, todo, title, done };
}
// docgen-example:end todo-store
