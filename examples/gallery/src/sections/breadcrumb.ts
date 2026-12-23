import { breadcrumb, defineBreadcrumb } from '@statebloom/ui/breadcrumb';
import { html } from '@statebloom/view/view';
import type { GallerySection } from '../section.js';

const SHORT = [
  { href: '#breadcrumb', label: 'Home' },
  { href: '#breadcrumb', label: 'Projects' },
  { href: '#breadcrumb', label: 'Quarterly report' },
];

const LONG = [
  { href: '#breadcrumb', label: 'Home' },
  { href: '#breadcrumb', label: 'Organisation' },
  { href: '#breadcrumb', label: 'Research and development' },
  { href: '#breadcrumb', label: 'Laboratory operations' },
  { href: '#breadcrumb', label: 'Equipment inventory' },
  { href: '#breadcrumb', label: 'Calibration schedules' },
  { href: '#breadcrumb', label: 'Annual calibration summary for the northern facility' },
];

export const section: GallerySection = {
  id: 'breadcrumb',
  title: 'Breadcrumb',
  group: 'Navigation',
  module: '@statebloom/ui/breadcrumb',
  summary:
    'A navigation trail where each ancestor is a link and the current page is plain text; a long trail wraps.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous link.' },
    { keys: 'Enter', action: 'Follow the focused link.' },
  ],
  render: () => {
    defineBreadcrumb(); // registers <sb-breadcrumb>
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Short trail</h3>
        ${breadcrumb({ items: SHORT, label: 'Project location' })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Long trail in a narrow container</h3>
        <div class="gallery-narrow">${breadcrumb({ items: LONG, label: 'Document location' })}</div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Single item</h3>
        ${breadcrumb({ items: [{ href: '#breadcrumb', label: 'Dashboard' }], label: 'Page location' })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        <sb-breadcrumb
          .configuration=${{ items: SHORT, label: 'Project location, element' }}
        ></sb-breadcrumb>
      </div>
    </div>`;
  },
};
