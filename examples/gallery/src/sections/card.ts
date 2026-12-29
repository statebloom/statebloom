import { button, defineButton } from '@statebloom/ui/button';
import { card, type CardSize, type CardTone, defineCard } from '@statebloom/ui/card';
import { html } from '@statebloom/view';
import type { GallerySection } from '../section.js';

const TONES: ReadonlyArray<[CardTone, string]> = [
  ['neutral', 'Neutral'],
  ['info', 'Info'],
  ['success', 'Success'],
  ['warning', 'Warning'],
  ['destructive', 'Destructive'],
];
const SIZES: ReadonlyArray<[CardSize, string]> = [
  ['sm', 'Small'],
  ['md', 'Medium'],
  ['lg', 'Large'],
];
const COVER = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 5"><path fill="#9db4c8" d="M0 0h16v5H0z"/><path fill="#5d7c97" d="M0 5 5 1l4 4 3-2 4 2z"/></svg>'
)}`;

export const section: GallerySection = {
  id: 'card',
  title: 'Card',
  group: 'Layout',
  module: '@statebloom/ui/card',
  summary:
    'A bordered surface container in five tones and three padding sizes, with regions for media, a header, a body and a footer.',
  render: () => {
    defineButton();
    defineCard(); // registers <sb-card>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Tones</h3>
        <div class="sb-grid">
          ${TONES.map(([tone, label]) =>
            card(
              { tone },
              html`<p class="sb:font-semibold">${label}</p>
                <p class="sb:text-sm">Last synced 4 minutes ago.</p>`
            )
          )}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Sizes</h3>
        <div class="sb-grid">
          ${SIZES.map(([size, label]) =>
            card(
              { size },
              html`<p class="sb:font-semibold">${label} padding</p>
                <p class="sb:text-sm">One sentence of body text.</p>`
            )
          )}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Regions</h3>
        <div class="sb-grid">
          ${card(
            {
              media: html`<img src=${COVER} alt="" />`,
              header: html`<p class="sb:m-0 sb:font-semibold">Riverside Tower</p>`,
              footer: button({ size: 'sm', variant: 'outline' }, 'Open Riverside Tower'),
            },
            html`<p class="sb:m-0 sb:text-sm">12 open tasks.</p>`
          )}
          <sb-card>
            <img data-card-media src=${COVER} alt="" />
            <div data-card-header><p class="sb:m-0 sb:font-semibold">Harbor Lofts</p></div>
            <div data-card-body><p class="sb:m-0 sb:text-sm">3 open tasks.</p></div>
            <div data-card-footer>
              <sb-button size="sm" variant="outline" label="Open Harbor Lofts"></sb-button>
            </div>
          </sb-card>
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <div class="sb-grid">
          <sb-card tone="info">
            <p class="sb:font-semibold">Info</p>
            <p class="sb:text-sm">Last synced 4 minutes ago.</p>
          </sb-card>
          <sb-card size="lg">
            <p class="sb:font-semibold">Large padding</p>
            <p class="sb:text-sm">One sentence of body text.</p>
          </sb-card>
        </div>
      </div>
    </div>`;
  },
};
