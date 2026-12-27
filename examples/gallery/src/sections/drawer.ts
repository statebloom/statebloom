import { button } from '@statebloom/ui/button';
import { drawer, type DrawerPlacement } from '@statebloom/ui/drawer';
import { defineInput } from '@statebloom/ui/input';
import { html, signal } from '@statebloom/view/view';
import { live } from '../live.js';
import type { GallerySection } from '../section.js';

const PLACEMENTS: ReadonlyArray<[DrawerPlacement, string]> = [
  ['inline-start', 'Open from the start edge…'],
  ['inline-end', 'Open from the end edge…'],
  ['block-end', 'Open from the bottom edge…'],
];

export const section: GallerySection = {
  id: 'drawer',
  title: 'Drawer',
  group: 'Overlays',
  module: '@statebloom/ui/drawer',
  summary:
    'A modal panel that slides in from the start edge, the end edge or the bottom. Start and end follow the writing direction.',
  keys: [
    {
      keys: 'Tab / Shift+Tab',
      action: 'Move within the drawer and wrap at its ends; the page behind it is out of reach.',
    },
    { keys: 'Enter or Space', action: 'Activate the focused button.' },
    { keys: 'Escape', action: 'Close the drawer and return focus to the button that opened it.' },
  ],
  render: () => {
    defineInput(); // registers <sb-input>
    const applied = signal('No filter applied.');

    function open(placement: DrawerPlacement): void {
      let draft = '';
      const handle = drawer({
        placement,
        title: 'Filter tasks',
        description: 'Show only tasks whose title contains the text.',
        body: html`<sb-input
          .configuration=${{
            autocomplete: 'off',
            label: 'Title contains',
            name: `drawer-filter-${placement}`,
            onInput: (value: string) => {
              draft = value;
            },
          }}
        ></sb-input>`,
        actions: [
          { label: 'Cancel', variant: 'outline', onSelect: () => handle.destroy() },
          {
            label: 'Apply',
            onSelect: () => {
              applied.set(draft.trim() === '' ? 'No filter applied.' : `Filter: "${draft.trim()}"`);
              handle.destroy();
            },
          },
        ],
        onClose: () => handle.destroy(),
      });
    }

    return html`<div class="gallery-stack">
      <div class="gallery-row">
        ${PLACEMENTS.map(([placement, label]) =>
          button({ attrs: { 'data-gallery-open': '' }, onClick: () => open(placement) }, label)
        )}
      </div>
      ${live(() => html`<p>${applied()}</p>`)}
    </div>`;
  },
};
