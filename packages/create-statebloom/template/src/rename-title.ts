// The keyboard-and-focus example: an inline "rename" control, authored with `defineView` like the
// counter, but built to be used without a pointer. src/rename-title.a11y.test.ts proves each
// behavior below with real keyboard and focus events, plus an axe scan.
//
// What it demonstrates, in the order an author meets them:
//   - Native elements first. A <button> is focusable and fires `click` on Enter and Space without
//     extra code. A <form> submits on Enter in its field. A <label> names its field. No ARIA role is
//     needed anywhere, so none is used.
//   - Focus entry. "Rename" swaps the text for a field; focus moves into that field so typing
//     starts where the user is looking.
//   - Focus return. Save and Cancel both put focus back on "Rename". Without this, focus would fall
//     to <body> when the form is removed, and a keyboard user would start over from the top.
//   - Escape cancels, as it does in most editors.
//   - Announcing the result. The saved title appears on screen, but a screen reader is not reading
//     that part of the page, so `announce()` (the shared live region from @statebloom/view)
//     reports it. Never add a component-local aria-live element for a message like this.
//
// The `defineView` call is at the top level, so importing this module registers the element and
// `@statebloom/vite-plugin` lets the module accept its own hot updates (see hello-counter.ts).
import { announce, createRef, defineView, html, ref, signal } from '@statebloom/view';

/** Tag the rename example registers under. */
export const RENAME_TITLE_TAG = 'sb-rename-title';

/** The rename example's generated class. Importing this module registers it once. */
export const RenameTitle = defineView({
  tag: RENAME_TITLE_TAG,
  state: (_inputs, host) => {
    const title = signal('Write the docs');
    const editing = signal(false);
    const field = createRef<HTMLInputElement>();
    const renameButton = createRef<HTMLButtonElement>();

    // Switch templates, then wait for the new one to be in the DOM before moving focus into it.
    // `requestUpdate()` + `updateComplete` waits for that commit whatever render scheduler the
    // element uses.
    async function setEditing(next: boolean): Promise<void> {
      editing.set(next);
      host.requestUpdate();
      await host.updateComplete;
    }

    async function startEditing(): Promise<void> {
      await setEditing(true);
      field.value?.focus();
      field.value?.select();
    }

    async function finishEditing(message?: string): Promise<void> {
      await setEditing(false);
      renameButton.value?.focus();
      if (message !== undefined) announce(message);
    }

    function onSubmit(event: SubmitEvent): void {
      event.preventDefault();
      const next = field.value?.value.trim() ?? '';
      // `required` stops an empty submit in the browser; this also rejects whitespace only.
      if (next === '') return;
      title.set(next);
      void finishEditing(`Renamed to ${next}`);
    }

    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      void finishEditing();
    }

    return {
      title,
      editing,
      field,
      renameButton,
      onRename: () => void startEditing(),
      onCancel: () => void finishEditing(),
      onSubmit,
      onKeydown,
    };
  },
  template: ({ title, editing, field, renameButton, onRename, onCancel, onSubmit, onKeydown }) =>
    editing()
      ? html`
          <form @submit=${onSubmit} @keydown=${onKeydown}>
            <label>Title <input ${ref(field)} name="title" required .value=${title()} /></label>
            <button type="submit">Save</button>
            <button type="button" @click=${onCancel}>Cancel</button>
          </form>
        `
      : html`
          <p>
            <span>${title()}</span>
            <button type="button" ${ref(renameButton)} @click=${onRename}>Rename</button>
          </p>
        `,
});
