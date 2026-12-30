// The dialog that edits a task. `openDialog()` moves focus in and back, and `declarativeForm()` shows the
// messages of `parseTaskEdit`, stays busy while a save runs, and keeps the text when it fails. Its Save
// and Cancel are in the footer of the dialog, which stays in view under a long form.
import { openDialog, type DialogAction } from '@statebloom/ui/dialog';
import { declarativeForm, type DeclarativeField } from '@statebloom/ui/forms';
import { toast } from '@statebloom/view/overlays';
import { parseTaskEdit, STATUSES, type Task, type TaskEdit } from './task';
import { saveTask } from './task-store';

/** The id of the form, which the Save button names to submit it. */
const FORM_ID = 'edit-task';

const FIELDS: readonly DeclarativeField[] = [
  { kind: 'input', label: 'Title', maxLength: 80, name: 'title', required: true },
  { kind: 'input', label: 'Owner', maxLength: 80, name: 'owner', required: true },
  { kind: 'select', label: 'Status', name: 'status', options: STATUSES },
];

export function openTaskDialog({ id, owner, status, title }: Task): void {
  let open = true;
  let busy = false;
  // Cancel does nothing while a save runs, and keeps the focus it may have.
  const actions = (): DialogAction[] => [
    {
      attrs: { 'aria-disabled': busy ? 'true' : undefined },
      id: 'cancel',
      label: 'Cancel',
      onSelect: () => {
        if (!busy) close();
      },
      variant: 'ghost',
    },
    {
      form: FORM_ID,
      id: 'save',
      label: 'Save',
      loading: busy,
      // The button submits the form by itself.
      onSelect: () => {},
      type: 'submit',
      variant: 'primary',
    },
  ];
  const handle = openDialog({
    actions: actions(),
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
      formId: FORM_ID,
      hideActions: true,
      initialValues: { owner, status, title },
      onLoadingChange: ({ loading }) => {
        busy = loading;
        handle.update({ actions: actions() });
      },
      parse: parseTaskEdit,
      submitLabel: 'Save',
    }),
    heading: 'Edit task',
    onClose: close,
  });

  function close(): void {
    open = false;
    handle.destroy();
  }
}
