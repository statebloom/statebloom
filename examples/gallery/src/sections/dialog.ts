import { button } from '@statebloom/ui/button';
import { alertDialog, dialog } from '@statebloom/ui/dialog';
import { defineInput } from '@statebloom/ui/input';
import { html, signal } from '@statebloom/view/view';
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
    defineInput(); // registers <sb-input>
    const projectName = signal('Quarterly report');
    const deleted = signal(false);

    function openRename(): void {
      let draft = projectName();
      const handle = dialog({
        title: 'Rename project',
        description: 'Pick a name your team will recognise.',
        message: 'The new name shows in every list that mentions the project.',
        body: html`<sb-input
          .configuration=${{
            autocomplete: 'off',
            label: 'Project name',
            name: 'project-name',
            onInput: (value: string) => {
              draft = value;
            },
            value: draft,
          }}
        ></sb-input>`,
        actions: [
          { label: 'Cancel', variant: 'outline', onSelect: () => handle.destroy() },
          {
            label: 'Save',
            onSelect: () => {
              if (draft.trim() !== '') projectName.set(draft.trim());
              handle.destroy();
            },
          },
        ],
        onClose: () => handle.destroy(),
      });
    }

    function openDelete(): void {
      const handle = alertDialog({
        title: 'Delete project?',
        description: 'This removes the project and its 12 tasks. You cannot undo it.',
        actions: [
          { label: 'Keep project', variant: 'outline', onSelect: () => handle.destroy() },
          {
            label: 'Delete project',
            tone: 'destructive',
            onSelect: () => {
              deleted.set(true);
              handle.destroy();
            },
          },
        ],
        onClose: () => handle.destroy(),
      });
    }

    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Dialog with a form control</h3>
        <div class="gallery-row">
          ${button({ attrs: { 'data-gallery-open': '' }, onClick: openRename }, 'Rename project…')}
          ${live(() => html`<span>Current name: ${projectName()}</span>`)}
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Alert dialog</h3>
        <div class="gallery-row">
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
