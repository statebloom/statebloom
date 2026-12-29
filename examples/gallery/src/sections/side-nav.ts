import { defineSideNav, sideNav } from '@statebloom/ui/side-nav';
import { html } from '@statebloom/view';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'side-nav',
  title: 'Side navigation',
  group: 'Navigation',
  module: '@statebloom/ui/side-nav',
  summary:
    'The links of an application: your own list, with groups that open and a mark on the current page.',
  keys: [
    { keys: 'Tab / Shift+Tab', action: 'Move to the next or previous link or group.' },
    { keys: 'Enter', action: 'Follow the focused link.' },
    { keys: 'Enter or Space', action: 'On a group, open or close it.' },
  ],
  render: () => {
    defineSideNav(); // registers <sb-side-nav>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">With groups</h3>
        <nav class="sb:w-full sb:max-w-xs" aria-label="Project">
          ${sideNav(
            {},
            html`<ul>
              <li><a href="#side-nav">Overview</a></li>
              <li><a href="#side-nav">Tasks</a></li>
              <li>
                <details open>
                  <summary>Reports</summary>
                  <ul>
                    <li><a href="#side-nav" aria-current="page">Progress</a></li>
                    <li><a href="#side-nav">Costs and forecasts for the next quarter</a></li>
                  </ul>
                </details>
              </li>
              <li>
                <details>
                  <summary>Settings</summary>
                  <ul>
                    <li><a href="#side-nav">Members</a></li>
                    <li><a href="#side-nav">Notifications</a></li>
                  </ul>
                </details>
              </li>
            </ul>`
          )}
        </nav>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <nav class="sb:w-full sb:max-w-xs" aria-label="Account">
          <sb-side-nav>
            <ul>
              <li><a href="#side-nav" aria-current="page">Profile</a></li>
              <li><a href="#side-nav">Billing</a></li>
            </ul>
          </sb-side-nav>
        </nav>
      </div>
    </div>`;
  },
};
