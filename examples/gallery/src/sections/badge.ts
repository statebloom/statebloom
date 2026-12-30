import { badge, type BadgeTone, defineBadge } from '@statebloom/ui/badge';
import { html } from '@statebloom/view';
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
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Tones</h3>
        <div class="sb-cluster">${TONES.map(([tone, label]) => badge({ tone }, label))}</div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">With an accessible name</h3>
        <div class="sb-cluster">
          ${badge({ label: '3 unread messages', tone: 'info' }, '3')}
          ${badge({ label: '12 failed jobs', tone: 'destructive' }, '12')}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <div class="sb-cluster">
          <sb-badge tone="success">Active</sb-badge>
          <sb-badge label="5 open reviews" tone="info">5</sb-badge>
        </div>
      </div>
    </div>`;
  },
};
