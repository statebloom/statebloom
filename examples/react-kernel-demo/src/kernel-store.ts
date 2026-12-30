// The demo's kernel-backed store. Adopts the kernel-lite tier `createLocalStore` (in-memory intent
// log, no sync/Postgres/worker) and injects `@statebloom/view`'s real `signal`, so
// `title`/`done`/`rejects` are signals-reactive `computed`s: each re-runs on the next
// `update`/`applyServerResult` because it reads `store.project`/`store.log` through the same backing signal.
// The confirm/reject verdicts come from `./fake-server`, which calls the store's server-result seam
// (`applyServerResult`). The `Todo` entity type lives in the app (`./todo`), never in the kernel.
import { asEntityId, type EntityId, type IntentId } from '@statebloom/core';
import { createLocalStore, type IntentReject, type LocalStore } from '@statebloom/store';
import { computed, signal, type Computed } from '@statebloom/view';
import type { Todo } from './todo.js';

/** Raw entity id, used both to key the seeded base row and (wrapped) as the `EntityId` for reads. */
const TODO_ID = 'todo-write-docs';

export interface KernelTodoStore {
  /** The reactive done-flag; re-derives whenever an `update`/`applyServerResult` changes the projection. */
  readonly done: Computed<boolean>;
  /** Append an optimistic edit to the todo; returns its intent id (hand to fake-server confirm/reject). */
  edit(change: Partial<Todo>): IntentId;
  /** Every write the server refused and the user has not retried or discarded yet, oldest first. */
  readonly rejects: Computed<ReadonlyArray<IntentReject<Todo>>>;
  readonly store: LocalStore<Todo>;
  /** The reactive title; re-derives on every projection change. */
  readonly title: Computed<string>;
  readonly todo: EntityId;
}

/** The user's words for a refused change to the todo titled `title`; never the audit label. */
export function describeRejectedChange(change: Partial<Todo>, title: string): string {
  if (change.title !== undefined) return `Renaming "${title}" to "${change.title}" was not saved.`;
  if (change.done !== undefined) {
    return `Marking "${title}" as ${change.done ? 'done' : 'not done'} was not saved.`;
  }
  return `A change to "${title}" was not saved.`;
}

/** Build the demo store: an authoritative base todo, signals-reactive reads, and a one-line
 *  optimistic `edit`. The base matters: the kernel-lite overlay rule is `base ⊕ every live intent`,
 *  so seeding a base is what lets a partial edit (e.g. just `{ done }`) compose over the todo's
 *  other fields, and lets a rejected edit fall cleanly back to the persisted value. */
export function createKernelTodoStore(): KernelTodoStore {
  const todo = asEntityId(TODO_ID);
  // Inject the real `signal`, so `store.project`/`store.log` reads are tracked and the `computed`s
  // below re-run automatically on every `update`/`applyServerResult`.
  // Base revision 1 = the first stored revision (0 means "no row yet" and is refused as a base).
  // An optimistic edit is `pending` (always overlays); `confirm` assigns serverRevision 2, which
  // stays overlaying because it is > the base revision (the confirmed handoff only lets go once
  // base catches up). See the kernel `applyServerResult` tests for the same rule.
  const store = createLocalStore<Todo>({
    signalFactory: signal,
    base: { [TODO_ID]: { revision: 1, value: { title: 'Write the docs', done: false } } },
  });

  const title = computed(() => store.project(todo)?.value.title ?? '(none)');
  const done = computed(() => store.project(todo)?.value.done ?? false);
  const rejects = computed(() => store.log.rejects);

  return {
    done,
    edit: (change) => store.update(todo, change),
    rejects,
    store,
    title,
    todo,
  };
}
