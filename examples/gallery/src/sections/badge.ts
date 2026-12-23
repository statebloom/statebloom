import { badge, type BadgeTone, defineBadge } from '@statebloom/ui/badge';
import { html } from '@statebloom/view/view';
import type { GallerySection } from '../section.js';

const TONES: ReadonlyArray<[BadgeTone, string]> = [
  ['neutral', 'Draft'],
  ['info', 'In review'],
  ['success', 'Active'],
  ['warning', 'Expiring'],
  ['destructive', 'Failed'],
];

export const section: GallerySection = {
  id: 'badge',
  title: 'Badge',
  group: 'Data display',
  module: '@statebloom/ui/badge',
  summary: 'A short status label in five tones.',
  render: () => {
    defineBadge(); // registers <sb-badge>
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Tones</h3>
        <div class="gallery-row">${TONES.map(([tone, label]) => badge({ tone }, label))}</div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">With an accessible name</h3>
        <div class="gallery-row">
          ${badge({ ariaLabel: '3 unread messages', tone: 'info' }, '3')}
          ${badge({ ariaLabel: '12 failed jobs', tone: 'destructive' }, '12')}
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        <div class="gallery-row">
          <sb-badge .configuration=${{ tone: 'success' }}>Active</sb-badge>
          <sb-badge .configuration=${{ ariaLabel: '5 open reviews', tone: 'info' }}>5</sb-badge>
        </div>
      </div>
    </div>`;
  },
};
