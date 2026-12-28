// The dialog that edits a task. `dialog()` moves focus in and back, and `declarativeForm()` shows the
// messages of `parseTaskEdit`, stays busy while a save runs, and keeps the text when it fails.
import { dialog } from '@statebloom/ui/dialog';
import { declarativeForm, type DeclarativeField } from '@statebloom/ui/forms';
import { toast } from '@statebloom/view/overlays';
import { parseTaskEdit, STATUSES, type Task, type TaskEdit } from './task';
import { saveTask } from './task-store';

const FIELDS: readonly DeclarativeField[] = [
  { kind: 'input', label: 'Title', maxLength: 80, name: 'title', required: true },
  { kind: 'input', label: 'Owner', maxLength: 80, name: 'owner', required: true },
  { kind: 'select', label: 'Status', name: 'status', options: STATUSES },
];

export function openTaskDialog({ id, owner, status, title }: Task): void {
  let open = true;
  const handle = dialog({
    body: declarativeForm({
      commit: async (edit: TaskEdit) => {
        try {
          await saveTask(id, edit);
        } catch (error) {
          // The user closed the dialog while the save ran, so the form can no longer tell them.
          if (!open) toast.error(`“${edit.title}” was not saved.`);
          throw error;
        }
        close();
        toast.success(`Saved “${edit.title}”.`);
      },
      // An empty path puts the message above the fields, where the form also announces it.
      commitError: () => [
        {
          message: 'The server did not save this task. Your text is still here. Try again.',
          path: [],
        },
      ],
      fields: FIELDS,
      initialValues: { owner, status, title },
      onFormCancel: close,
      parse: parseTaskEdit,
      submitLabel: 'Save',
      submittingLabel: 'Saving…',
    }),
    heading: 'Edit task',
    onClose: close,
  });

  function close(): void {
    open = false;
    handle.destroy();
  }
}
