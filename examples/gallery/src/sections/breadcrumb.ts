import { breadcrumb, defineBreadcrumb } from '@statebloom/ui/breadcrumb';
import { html } from '@statebloom/view';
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
    'A navigation trail where each ancestor is a link and the current page is plain text; a long trail wraps. Or the list of links the page wrote.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous link.' },
    { keys: 'Enter', action: 'Follow the focused link.' },
  ],
  render: () => {
    defineBreadcrumb(); // registers <sb-breadcrumb>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Short trail</h3>
        ${breadcrumb({ items: SHORT, label: 'Project location' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Long trail in a narrow container</h3>
        <div class="sb:w-full sb:max-w-sm">
          ${breadcrumb({ items: LONG, label: 'Document location' })}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Single item</h3>
        ${breadcrumb({ items: [{ href: '#breadcrumb', label: 'Dashboard' }], label: 'Page location' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <sb-breadcrumb label="Project location, element" .items=${SHORT}></sb-breadcrumb>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Written list</h3>
        <sb-breadcrumb>
          <nav aria-label="Archive location">
            <ol>
              <li><a href="#breadcrumb">Archive</a></li>
              <li><a href="#breadcrumb">Reports</a></li>
              <li aria-current="page">Budget of last year</li>
            </ol>
          </nav>
        </sb-breadcrumb>
      </div>
    </div>`;
  },
};
