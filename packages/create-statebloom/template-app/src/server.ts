// Stands in for your server, so that the app runs without one. Replace what this module exports with
// requests to yours; nothing else knows that there is no server. It keeps nothing: a reload starts over.
//
// To see a save fail, write "fail" in the title of a task and save it. The first try is refused, as if
// the connection had dropped, and the next one goes through.
import { STATUSES, type Task, type TaskEdit } from './task';

const WORK = ['Draft', 'Review', 'Publish', 'Update'];
const SUBJECTS = ['report', 'budget', 'roadmap', 'handbook', 'invoice'];
const OWNERS = ['Maya Okafor', 'Daniel Reyes', 'Priya Nair'];

const pick = <Item>(items: readonly Item[], index: number): Item => items[index % items.length]!;

/** The tasks as the server has them when the app starts, all at revision 1. */
export const storedTasks: readonly Task[] = Array.from({ length: 40 }, (_, index) => ({
  id: `task-${index + 1}`,
  owner: pick(OWNERS, index),
  status: pick(STATUSES, index).value,
  title: `${pick(WORK, index)} the ${pick(SUBJECTS, index)} ${index + 1}`,
}));

const SAVE_TIME_MS = 500;
const revisions = new Map<string, number>();
const refused = new Set<string>();

/** Saves a task and answers with its new revision. Throws when the save did not go through. */
export async function putTask(id: string, { title }: TaskEdit): Promise<number> {
  await new Promise((resolve) => setTimeout(resolve, SAVE_TIME_MS));
  if (/fail/i.test(title) && !refused.delete(id)) {
    refused.add(id);
    throw new Error('The server did not answer.');
  }
  const revision = (revisions.get(id) ?? 1) + 1;
  revisions.set(id, revision);
  return revision;
}
