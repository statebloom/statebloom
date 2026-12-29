import {
  button,
  type ButtonSize,
  type ButtonTone,
  type ButtonVariant,
  defineButton,
} from '@statebloom/ui/button';
import { html, icon } from '@statebloom/view';
import type { GallerySection } from '../section.js';

const VARIANTS: ReadonlyArray<[ButtonVariant, string]> = [
  ['primary', 'Primary'],
  ['outline', 'Outline'],
  ['ghost', 'Ghost'],
  ['subtle', 'Subtle'],
];
const SIZES: ReadonlyArray<[ButtonSize, string]> = [
  ['sm', 'Small'],
  ['md', 'Medium'],
  ['lg', 'Large'],
];
const TONES: ReadonlyArray<[ButtonTone, string]> = [
  ['accent', 'Accent'],
  ['neutral', 'Neutral'],
  ['info', 'Info'],
  ['success', 'Success'],
  ['warning', 'Warning'],
  ['destructive', 'Destructive'],
];

export const section: GallerySection = {
  id: 'button',
  title: 'Button',
  group: 'Actions',
  module: '@statebloom/ui/button',
  summary:
    'A native button in four variants, three sizes and six tones, with disabled and loading states.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous button.' },
    { keys: 'Enter or Space', action: 'Activate the focused button.' },
  ],
  render: () => {
    defineButton(); // registers <sb-button>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Variants</h3>
        <div class="sb-cluster">
          ${VARIANTS.map(([variant, label]) => button({ variant }, label))}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Sizes</h3>
        <div class="sb-cluster">${SIZES.map(([size, label]) => button({ size }, label))}</div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Tones</h3>
        <div class="sb-cluster">
          ${TONES.map(([tone, label]) => button({ tone, variant: 'primary' }, label))}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">With an icon</h3>
        <div class="sb-cluster">
          ${button({}, icon('Download', { size: 'sm' }), 'Export')}
          ${button({ label: 'Add item', variant: 'outline' }, icon('Plus', { size: 'sm' }))}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">States</h3>
        <div class="sb-cluster">
          ${button({ disabled: true }, 'Disabled')}
          ${button({ disabled: true, variant: 'outline' }, 'Disabled outline')}
          ${button({ loading: true }, 'Saving')}
          ${button({ loading: true, variant: 'outline' }, 'Loading outline')}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <div class="sb-cluster">
          <sb-button label="Save"></sb-button>
          <sb-button label="Saving" loading></sb-button>
          <sb-button variant="outline">
            <button type="button">${icon('Download', { size: 'sm' })} Export</button>
          </sb-button>
          <sb-button variant="ghost"><a href="#button">Permalink</a></sb-button>
        </div>
      </div>
    </div>`;
  },
};
