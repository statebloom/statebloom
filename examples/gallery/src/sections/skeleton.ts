import { defineSkeleton, skeleton } from '@statebloom/ui/skeleton';
import { html } from '@statebloom/view';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'skeleton',
  title: 'Skeleton',
  group: 'Feedback',
  module: '@statebloom/ui/skeleton',
  summary:
    'A decorative placeholder shape for content that is still loading: a text line, a block or a circle.',
  render: () => {
    defineSkeleton(); // registers <sb-skeleton>
    return html`<div class="sb-stack">
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Text</h3>
        ${skeleton()} ${skeleton()} ${skeleton({ class: 'gallery-half' })}
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Block</h3>
        ${skeleton({ shape: 'block' })} ${skeleton({ shape: 'block', class: 'gallery-tall' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Circle</h3>
        <div class="sb-cluster">
          ${skeleton({ shape: 'circle' })}
          ${skeleton({ shape: 'circle', class: 'sb:h-12 sb:w-12' })}
        </div>
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Composed: a list row</h3>
        <div class="sb-cluster">
          ${skeleton({ shape: 'circle' })}
          <div class="sb-stack">${skeleton({ class: 'gallery-half' })} ${skeleton()}</div>
        </div>
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <div class="sb-cluster">
          <sb-skeleton shape="circle"></sb-skeleton>
          <div class="sb-stack">
            <sb-skeleton root-class="gallery-half"></sb-skeleton>
            <sb-skeleton></sb-skeleton>
          </div>
        </div>
      </div>
    </div>`;
  },
};
