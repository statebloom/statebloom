import {
  defineProgress,
  progress,
  type ProgressSize,
  type ProgressTone,
} from '@statebloom/ui/progress';
import { html } from '@statebloom/view';
import type { GallerySection } from '../section.js';

const VALUES: ReadonlyArray<number> = [0, 25, 60, 100];
const SIZES: ReadonlyArray<[ProgressSize, string]> = [
  ['sm', 'Small'],
  ['md', 'Medium'],
  ['lg', 'Large'],
];
const TONES: ReadonlyArray<[ProgressTone, string]> = [
  ['neutral', 'Paused'],
  ['info', 'Processing'],
  ['success', 'Upload complete'],
  ['warning', 'Storage nearly full'],
  ['destructive', 'Upload failed'],
];

export const section: GallerySection = {
  id: 'progress',
  title: 'Progress',
  group: 'Feedback',
  module: '@statebloom/ui/progress',
  summary:
    'A progress bar with a determinate value or an indeterminate animation, in three track sizes and five tones.',
  render: () => {
    defineProgress(); // registers <sb-progress>
    return html`<div class="sb-stack sb:w-full sb:max-w-sm">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Determinate</h3>
        ${VALUES.map((value) => progress({ label: `Upload, ${value} percent`, value }))}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Custom maximum</h3>
        ${progress({ label: 'Reviewed, 3 of 8 files', max: 8, value: 3 })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Indeterminate</h3>
        ${progress({ indeterminate: true, label: 'Syncing' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Sizes</h3>
        ${SIZES.map(([size, name]) =>
          progress({ label: `${name} track, 40 percent`, size, value: 40 })
        )}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Tones</h3>
        ${TONES.map(
          ([tone, state]) =>
            html`<p class="sb:mt-4 sb:mb-4">${state}</p>
              ${progress({ label: state, tone, value: 60 })}`
        )}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <sb-progress label="Upload, 40 percent" value="40"></sb-progress>
        <sb-progress label="Upload failed, 60 percent" tone="destructive" value="60"></sb-progress>
      </div>
    </div>`;
  },
};
