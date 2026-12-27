import {
  button,
  type ButtonSize,
  type ButtonTone,
  type ButtonVariant,
  defineButton,
} from '@statebloom/ui/button';
import { html, icon } from '@statebloom/view/view';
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
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Variants</h3>
        <div class="gallery-row">
          ${VARIANTS.map(([variant, label]) => button({ variant }, label))}
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Sizes</h3>
        <div class="gallery-row">${SIZES.map(([size, label]) => button({ size }, label))}</div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Tones</h3>
        <div class="gallery-row">
          ${TONES.map(([tone, label]) => button({ tone, variant: 'primary' }, label))}
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">With an icon</h3>
        <div class="gallery-row">
          ${button({}, icon('Download', { size: 'sm' }), 'Export')}
          ${button({ ariaLabel: 'Add item', variant: 'outline' }, icon('Plus', { size: 'sm' }))}
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">States</h3>
        <div class="gallery-row">
          ${button({ disabled: true }, 'Disabled')}
          ${button({ disabled: true, variant: 'outline' }, 'Disabled outline')}
          ${button({ loading: true }, 'Saving')}
          ${button({ loading: true, variant: 'outline' }, 'Loading outline')}
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        <div class="gallery-row">
          <sb-button .configuration=${{ content: 'Save' }}></sb-button>
          <sb-button
            .configuration=${{
              content: [icon('Download', { size: 'sm' }), 'Export'],
              variant: 'outline',
            }}
          ></sb-button>
          <sb-button .configuration=${{ content: 'Saving', loading: true }}></sb-button>
        </div>
      </div>
    </div>`;
  },
};
