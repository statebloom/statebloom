// "Time-travel your todo app in ~20 lines": the runnable example for StateBloom's kernel-lite tier.
// It adopts `createLocalStore` (an in-memory intent log, no sync/Postgres/worker) and injects
// `@statebloom/view`'s real `signal`, so the projection is signals-reactive: a `computed` over
// `store.project(id)` re-runs on every `update`, with no manual subscription wiring. Time-travel
// (`projectionAt`) comes with it: it is the same append-only log the devtools panel steps through.
//
// The `Todo` entity type lives here, in the example, never in the entity-agnostic kernel barrel.
import { asEntityId, type EntityId } from '@statebloom/core';
import { createLocalStore, type LocalStore } from '@statebloom/store';
import { computed, signal, type Computed } from '@statebloom/view';

/** A todo's overlayable value. Lives in the app, not the kernel (the store is generic over `V`). */
export interface Todo {
  readonly done: boolean;
  readonly title: string;
}

export interface TodoStore {
  /** The reactive, memoized done-flag; re-derives whenever an `update` changes the projection. */
  readonly done: Computed<boolean>;
  readonly store: LocalStore<Todo>;
  /** The reactive, memoized title; re-derives whenever an `update` changes the projection. */
  readonly title: Computed<string>;
  readonly todo: EntityId;
}

/** Build the demo todo store: create + update via `createLocalStore`, with signals-reactive reads. */
export function createTodoStore(): TodoStore {
  // Inject the real `signal`, so `store.project(...)` reads are tracked and the `computed`s below
  // re-run automatically on every `update`. Without `signal`, reactivity moves to
  // `store.subscribe`: the same store, no paradigm switch.
  const store = createLocalStore<Todo>({ signalFactory: signal });
  const todo = asEntityId('todo-write-docs');

  // In the local tier there is no server confirm/sync to advance `base`, so the create stands in for
  // it and a later edit overlays just the fields it writes: a partial delta composes with the create.
  store.update(todo, { title: 'Write the docs', done: false }); // create (one line, auto id/ts)
  store.update(todo, { done: true }); // mark done (a partial edit of the create)

  const title = computed(() => store.project(todo)?.value.title ?? '(none)');
  const done = computed(() => store.project(todo)?.value.done ?? false);

  return { store, todo, title, done };
}
