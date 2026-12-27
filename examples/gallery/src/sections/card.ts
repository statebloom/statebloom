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

export const section: GallerySection = {
  id: 'card',
  title: 'Card',
  group: 'Layout',
  module: '@statebloom/ui/card',
  summary: 'A bordered surface container in five tones and three padding sizes.',
  render: () => {
    defineCard(); // registers <sb-card>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">Tones</h3>
        <div class="sb-grid">
          ${TONES.map(([tone, label]) =>
            card(
              { tone },
              html`<p class="font-semibold">${label}</p>
                <p class="text-sm">Last synced 4 minutes ago.</p>`
            )
          )}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">Sizes</h3>
        <div class="sb-grid">
          ${SIZES.map(([size, label]) =>
            card(
              { size },
              html`<p class="font-semibold">${label} padding</p>
                <p class="text-sm">One sentence of body text.</p>`
            )
          )}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">As an element</h3>
        <div class="sb-grid">
          <sb-card tone="info">
            <p class="font-semibold">Info</p>
            <p class="text-sm">Last synced 4 minutes ago.</p>
          </sb-card>
          <sb-card size="lg">
            <p class="font-semibold">Large padding</p>
            <p class="text-sm">One sentence of body text.</p>
          </sb-card>
        </div>
      </div>
    </div>`;
  },
};
