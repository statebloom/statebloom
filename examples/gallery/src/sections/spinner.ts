import { defineSpinner, spinner, type SpinnerSize } from '@statebloom/ui/spinner';
import { html } from '@statebloom/view/view';
import type { GallerySection } from '../section.js';

const SIZES: ReadonlyArray<[SpinnerSize, string]> = [
  ['sm', 'Small'],
  ['md', 'Medium'],
  ['lg', 'Large'],
];

export const section: GallerySection = {
  id: 'spinner',
  title: 'Spinner',
  group: 'Feedback',
  module: '@statebloom/ui/spinner',
  summary: 'A spinning loading indicator in three sizes, announced as a status with a label.',
  render: () => {
    defineSpinner(); // registers <sb-spinner>
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Sizes</h3>
        <div class="gallery-row">
          ${SIZES.map(([size, name]) => spinner({ size, label: `${name} spinner` }))}
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Beside the text it describes</h3>
        <div class="gallery-row">
          ${spinner({ size: 'sm', label: 'Loading messages' })}<span>Loading messages…</span>
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        <div class="gallery-row">
          <sb-spinner .configuration=${{ label: 'Medium spinner' }}></sb-spinner>
        </div>
      </div>
    </div>`;
  },
};
