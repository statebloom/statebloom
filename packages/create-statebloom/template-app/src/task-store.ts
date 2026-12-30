// The tasks of the app, shared by every page. A template that calls `tasks()` renders again when one
// changes. The store shows a write at once, before the server has answered, and takes it back when the
// server refuses it.
import { asEntityId } from '@statebloom/core';
import { createLocalStore } from '@statebloom/store';
import { computed, signal } from '@statebloom/view';
import { putTask, storedTasks } from './server';
import type { Task, TaskEdit } from './task';

const store = createLocalStore<Task>({
  base: Object.fromEntries(storedTasks.map((task) => [task.id, { revision: 1, value: task }])),
  signalFactory: signal,
});

const ids = storedTasks.map(({ id }) => asEntityId(id));

/** Every task as the user sees it, with the writes that are still on their way. */
export const tasks = computed(() => ids.flatMap((id) => store.project(id)?.value ?? []));

/** Changes a task here and on the server. Rejects when the server did not save it. */
export async function saveTask(id: string, edit: TaskEdit): Promise<void> {
  const write = store.update(asEntityId(id), edit);
  try {
    const serverRevision = await putTask(id, edit);
    store.applyServerResult(write, { rebaseSiblings: true, serverRevision, type: 'ack' });
  } catch (error) {
    store.applyServerResult(write, { type: 'reject' });
    // The caller tells the user, so the store need not keep the refusal for a list of them.
    store.acknowledgeReject(write);
    throw error;
  }
}
