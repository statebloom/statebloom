// What a task is, and what the user may write into one.
import type { FormSchemaIssue, FormSchemaResult } from '@statebloom/view/forms';

export const STATUSES = [
  { label: 'Open', value: 'open' },
  { label: 'In review', value: 'review' },
  { label: 'Done', value: 'done' },
] as const;

export type Status = (typeof STATUSES)[number]['value'];

/** What the edit form changes. */
export interface TaskEdit {
  readonly owner: string;
  readonly status: Status;
  readonly title: string;
}

export interface Task extends TaskEdit {
  readonly id: string;
}

/**
 * Checks what the form holds. The result has the shape of a Zod `safeParse()`, so a Zod schema can take
 * the place of this function. Each message is shown under its field.
 */
export function parseTaskEdit(
  draft: Readonly<Record<string, unknown>>
): FormSchemaResult<TaskEdit> {
  const title = String(draft.title).trim();
  const owner = String(draft.owner).trim();
  const status = STATUSES.find(({ value }) => value === draft.status)?.value;
  const issues: FormSchemaIssue[] = [];
  if (title === '') issues.push({ message: 'Enter a title.', path: ['title'] });
  if (owner === '') issues.push({ message: 'Enter an owner.', path: ['owner'] });
  if (status === undefined) issues.push({ message: 'Choose a status.', path: ['status'] });
  return status === undefined || issues.length > 0
    ? { error: { issues }, success: false }
    : { data: { owner, status, title }, success: true };
}
