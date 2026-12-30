import { defineTextarea, textarea } from '@statebloom/ui/textarea';
import { html, signal } from '@statebloom/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

const FIELDS: ReadonlyArray<[string, Parameters<typeof textarea>[0]]> = [
  [
    'Default, with a hint',
    {
      label: 'Description',
      name: 'description',
      placeholder: 'What does this project do?',
      hint: 'Plain text. Visible to everyone in the workspace.',
    },
  ],
  ['Required, taller', { label: 'Release notes', name: 'notes', required: true, rows: 5 }],
  [
    'Maximum length, with the limit in the hint',
    {
      label: 'Short bio',
      name: 'bio',
      maxLength: 80,
      hint: 'Up to 80 characters.',
      defaultValue: 'Mathematician and writer.',
    },
  ],
  [
    'Invalid',
    {
      label: 'Feedback',
      name: 'feedback',
      defaultValue: 'ok',
      invalid: true,
      errorMessage: 'Write at least 10 characters so the team can act on it.',
    },
  ],
  [
    'Disabled',
    {
      label: 'Audit log',
      name: 'audit',
      defaultValue: 'Locked while the review is open.',
      disabled: true,
    },
  ],
  ['Hidden label', { label: 'Comment', hideLabel: true, placeholder: 'Add a comment' }],
  ['Small', { label: 'Note', name: 'note-sm', size: 'sm' }],
  ['Large', { label: 'Summary', name: 'summary-lg', size: 'lg' }],
];

export const section: GallerySection = {
  id: 'textarea',
  title: 'Textarea',
  group: 'Forms',
  module: '@statebloom/ui/textarea',
  summary:
    'A labelled multi-line text field with hint text and an error message, rendered by the element or around your own <textarea>.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous field.' },
    { keys: 'Enter', action: 'Start a new line.' },
  ],
  render: () => {
    defineTextarea(); // registers <sb-textarea>
    const text = signal('Draft reply');
    return html`<div class="sb-stack">
      <div class="sb-grid">
        ${FIELDS.map(
          ([title, options]) =>
            html`<div class="sb-stack sb:w-full sb:max-w-sm">
              <h3 class="sb-heading sb:text-sm sb:text-text-muted">${title}</h3>
              ${textarea(options)}
            </div>`
        )}
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Driven by a value, with its length</h3>
        ${live(() =>
          textarea({ label: 'Reply', onInput: (value) => text.set(value), value: text() })
        )}
        ${readout('Characters', () => String(text().length))}
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Your own field</h3>
        <sb-textarea hint="Only the team sees this.">
          <label>Internal note <textarea name="own-note" rows="3"></textarea></label>
        </sb-textarea>
      </div>
    </div>`;
  },
};
