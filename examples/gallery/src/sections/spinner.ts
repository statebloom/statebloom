import { defineSpinner, spinner, type SpinnerSize } from '@statebloom/ui/spinner';
import { html } from '@statebloom/view';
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
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Sizes</h3>
        <div class="sb-cluster">
          ${SIZES.map(([size, name]) => spinner({ size, label: `${name} spinner` }))}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Beside the text it describes</h3>
        <div class="sb-cluster">
          ${spinner({ size: 'sm', label: 'Loading messages' })}<span>Loading messages…</span>
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <div class="sb-cluster">
          <sb-spinner label="Medium spinner"></sb-spinner>
        </div>
      </div>
    </div>`;
  },
};
