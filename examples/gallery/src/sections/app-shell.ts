import { appShell, defineAppShell } from '@statebloom/ui/app-shell';
import { sideNav } from '@statebloom/ui/side-nav';
import { html, ref, type TemplateResult } from '@statebloom/view';
import type { GallerySection } from '../section.js';

// The gallery page has its one `<main>` already, so a `<section>` stands for it here.
const parts = (name: string): TemplateResult =>
  html`<header><strong>Acme</strong></header>
    <nav aria-label=${name}>
      ${sideNav(
        {},
        html`<ul>
          <li><a href="#app-shell" aria-current="page">Overview</a></li>
          <li><a href="#app-shell">Tasks</a></li>
          <li>
            <details>
              <summary>Reports</summary>
              <ul>
                <li><a href="#app-shell">Progress</a></li>
                <li><a href="#app-shell">Costs</a></li>
              </ul>
            </details>
          </li>
        </ul>`
      )}
    </nav>
    <section class="sb-stack sb:p-4" aria-label=${`${name}, page`}>
      <h4 class="sb-heading">Overview</h4>
      <p class="sb-text">Twelve open tasks. The next inspection is on Thursday.</p>
    </section>`;

// The shell draws the button itself, so the overlay marker the browser check looks for goes onto it once
// it is there.
const markToggle = (demo?: Element): void => {
  queueMicrotask(() =>
    demo?.querySelector('[data-app-shell-toggle]')?.setAttribute('data-gallery-open', '')
  );
};

export const section: GallerySection = {
  id: 'app-shell',
  title: 'Application shell',
  group: 'Layout',
  module: '@statebloom/ui/app-shell',
  summary:
    'The frame of an application: your header, navigation and main region. Where it is narrow, a button opens the navigation as a panel.',
  keys: [
    { keys: 'Enter or Space', action: 'On the menu button, open or close the navigation.' },
    { keys: 'Tab / Shift+Tab', action: 'Move through the links. Leaving the panel closes it.' },
    { keys: 'Escape', action: 'Close the panel. Focus goes back to the menu button.' },
  ],
  render: () => {
    defineAppShell(); // registers <sb-app-shell>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Wide enough for a column</h3>
        <div class="sb:border sb:border-border">${appShell({}, parts('Wide'))}</div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Narrow, as an element</h3>
        <div class="sb:w-full sb:max-w-sm sb:border sb:border-border" ${ref(markToggle)}>
          <sb-app-shell data-narrow-shell>${parts('Narrow')}</sb-app-shell>
        </div>
      </div>
    </div>`;
  },
};
