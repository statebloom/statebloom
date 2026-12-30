import { button } from '@statebloom/ui/button';
import { openAlertDialog, openDialog } from '@statebloom/ui/dialog';
import { input } from '@statebloom/ui/input';
import { html, signal } from '@statebloom/view';
import { live } from '../live.js';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'dialog',
  title: 'Dialog',
  group: 'Overlays',
  module: '@statebloom/ui/dialog',
  summary:
    'A modal dialog and its interrupting alert variant, opened imperatively with a body and footer actions.',
  keys: [
    {
      keys: 'Tab / Shift+Tab',
      action: 'Move within the dialog and wrap at its ends; the page behind it is out of reach.',
    },
    { keys: 'Enter or Space', action: 'Activate the focused button.' },
    { keys: 'Escape', action: 'Close the dialog and return focus to the button that opened it.' },
  ],
  render: () => {
    const projectName = signal('Quarterly report');
    const deleted = signal(false);

    function openRename(): void {
      let draft = projectName();
      const handle = openDialog({
        heading: 'Rename project',
        description: 'Pick a name your team will recognise.',
        message: 'The new name shows in every list that mentions the project.',
        body: input({
          autocomplete: 'off',
          defaultValue: draft,
          label: 'Project name',
          name: 'project-name',
          onInput: (value) => {
            draft = value;
          },
        }),
        actions: [
          { label: 'Cancel', variant: 'outline', onSelect: () => handle.dispose() },
          {
            label: 'Save',
            onSelect: () => {
              if (draft.trim() !== '') projectName.set(draft.trim());
              handle.dispose();
            },
          },
        ],
        onClose: () => handle.dispose(),
      });
    }

    function openDelete(): void {
      const handle = openAlertDialog({
        heading: 'Delete project?',
        description: 'This removes the project and its 12 tasks. You cannot undo it.',
        actions: [
          { label: 'Keep project', variant: 'outline', onSelect: () => handle.dispose() },
          {
            label: 'Delete project',
            tone: 'destructive',
            onSelect: () => {
              deleted.set(true);
              handle.dispose();
            },
          },
        ],
        onClose: () => handle.dispose(),
      });
    }

    function openTerms(): void {
      const handle = openDialog({
        heading: 'Terms of use',
        body: html`${Array.from(
          { length: 20 },
          (_, clause) => html`<p>Clause ${clause + 1}. Keep a copy of what you upload.</p>`
        )}`,
        actions: [
          { label: 'Decline', variant: 'outline', onSelect: () => handle.dispose() },
          { label: 'Accept', onSelect: () => handle.dispose() },
        ],
        onClose: () => handle.dispose(),
      });
    }

    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Dialog with a form control</h3>
        <div class="sb-cluster">
          ${button({ attrs: { 'data-gallery-open': '' }, onClick: openRename }, 'Rename project…')}
          ${live(() => html`<span>Current name: ${projectName()}</span>`)}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Long text</h3>
        <div class="sb-cluster">
          ${button({ attrs: { 'data-gallery-open': '' }, onClick: openTerms }, 'Read the terms…')}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Alert dialog</h3>
        <div class="sb-cluster">
          ${button(
            {
              attrs: { 'data-gallery-open': '' },
              onClick: openDelete,
              tone: 'destructive',
              variant: 'outline',
            },
            'Delete project…'
          )}
          ${live(() => html`<span>${deleted() ? 'The project was deleted.' : 'The project exists.'}</span>`)}
        </div>
      </div>
    </div>`;
  },
};
