// The code samples of the docs site's "Keyboard shortcuts" page (site/src/pages/shortcuts.astro). Each is a
// `docgen-example` block (site/scripts/lib/doc-examples.mjs) the page prints as is. shortcuts.test.ts checks
// what the page says each one does.
import { computed, defineView, html, ifDefined, signal } from '@statebloom/view';
import { command } from '@statebloom/view/overlays';
import { bindShortcuts, shortcutAria, shortcutText } from '@statebloom/view/shortcuts';

// docgen-example:start actions
export const unsaved = signal(0);

/** What the user can do. Each action is written once, with its keys and when it is not allowed. */
const actions = [
  {
    id: 'save',
    label: 'Save',
    keys: 'mod+s',
    disabled: computed(() => unsaved() === 0),
    run: () => unsaved.set(0),
  },
  { id: 'add', label: 'Add a line', keys: 'n', run: () => unsaved.set(unsaved() + 1) },
];
// docgen-example:end actions

// docgen-example:start toolbar
export const NoteToolbar = defineView({
  tag: 'docs-note-toolbar',
  state: (_inputs, host) => {
    host.addDisposer(bindShortcuts(() => actions));
  },
  template: () => html`
    ${actions.map(
      ({ disabled, keys, label, run }) => html`
        <button
          type="button"
          aria-keyshortcuts=${ifDefined(shortcutAria(keys))}
          ?disabled=${disabled?.()}
          @click=${run}
        >
          ${label} <kbd aria-hidden="true">${shortcutText(keys)}</kbd>
        </button>
      `
    )}
    ${command({
      label: 'Commands',
      items: actions.map(({ disabled, id, keys, label }) => ({
        disabled: disabled?.() ?? false,
        id,
        label,
        shortcut: shortcutText(keys),
      })),
      onItemActivate: ({ item }) => actions.find(({ id }) => id === item.id)?.run(),
    })}
  `,
});
// docgen-example:end toolbar

// docgen-example:start setting
export const singleKeys = signal(true); // a checkbox in the settings of the application
export const inboxKeys = signal('g i'); // a text field there

export function bindNavigation(openInbox: () => void): () => void {
  return bindShortcuts(() => (singleKeys() ? [{ keys: inboxKeys(), run: openInbox }] : []));
}
// docgen-example:end setting

// docgen-example:start scope
export const NewNote = defineView({
  tag: 'docs-new-note', // rendered inside a dialog
  state: (_inputs, host) => {
    const sent = signal(false);
    host.addDisposer(
      bindShortcuts(() => [{ keys: 'mod+Enter', run: () => sent.set(true) }], { scope: host })
    );
    return { sent };
  },
  template: ({ sent }) => html`
    <label>Note <textarea></textarea></label>
    <p>${sent() ? 'Sent' : ''}</p>
  `,
});
// docgen-example:end scope
