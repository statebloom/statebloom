import { defineFileInput, fileInput, type FileState } from '@statebloom/ui/file-input';
import { html, signal } from '@statebloom/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

/** A file made here, as if someone had chosen it. */
const file = (name: string, size: number, type = ''): File =>
  new File([new Uint8Array(size)], name, { type });

export const section: GallerySection = {
  id: 'file-input',
  title: 'File input',
  group: 'Forms',
  module: '@statebloom/ui/file-input',
  summary:
    'A field for files with a list of what was chosen, rendered by the element or around your own file input.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move between the field and the Remove buttons.' },
    { keys: 'Enter or Space', action: 'Open the file dialog, or remove the file.' },
  ],
  render: () => {
    defineFileInput(); // registers <sb-file-input>
    const files = signal<readonly File[]>([]);
    const [report, plan, scan] = [
      file('Report.pdf', 48_200),
      file('Plan of the second floor.pdf', 31_000),
      file('Scan.pdf', 12_400),
    ];
    const states = new Map<File, FileState>([
      [report, { status: 'done' }],
      [plan, { progress: 40, status: 'uploading' }],
      [scan, { message: 'The connection was lost. Remove it and try again.', status: 'error' }],
    ]);
    return html`<div class="gallery-stack">
      <div class="gallery-stack gallery-narrow">
        <h3 class="gallery-label">Several files, with limits</h3>
        ${fileInput({
          accept: '.pdf,image/*',
          hint: 'PDF or images, up to 3 files of 5 MB. You can drop them here.',
          label: 'Attachments',
          maxFiles: 3,
          maxSize: 5_000_000,
          multiple: true,
          onChange: (chosen) => files.set(chosen),
        })}
        ${readout('Files', () => String(files().length))}
      </div>
      <div class="gallery-grid">
        <div class="gallery-stack gallery-narrow">
          <h3 class="gallery-label">Files on their way</h3>
          ${fileInput({
            fileStates: states,
            files: [report, plan, scan],
            label: 'Documents',
            multiple: true,
          })}
        </div>
        <div class="gallery-stack gallery-narrow">
          <h3 class="gallery-label">Limits not kept</h3>
          ${fileInput({
            accept: '.png',
            files: [file('photo.png', 2400), file('notes.txt', 100, 'text/plain')],
            label: 'Photo',
            maxSize: 2000,
          })}
        </div>
        <div class="gallery-stack gallery-narrow">
          <h3 class="gallery-label">Required, with an error of the page</h3>
          ${fileInput({
            errorMessage: 'Add the signed contract.',
            invalid: true,
            label: 'Contract',
            required: true,
          })}
        </div>
        <div class="gallery-stack gallery-narrow">
          <h3 class="gallery-label">Disabled</h3>
          ${fileInput({
            disabled: true,
            files: [file('Certificate.pdf', 9000)],
            label: 'Certificate',
          })}
        </div>
      </div>
      <div class="gallery-stack gallery-narrow">
        <h3 class="gallery-label">Your own file input</h3>
        <sb-file-input hint="A PNG of up to 1 MB." max-size="1000000">
          <label>Logo <input type="file" name="own-logo" accept=".png" /></label>
        </sb-file-input>
      </div>
    </div>`;
  },
};
