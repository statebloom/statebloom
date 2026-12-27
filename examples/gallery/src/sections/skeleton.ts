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
      <div class="sb-stack w-full max-w-sm">
        <h3 class="sb-heading text-sm text-text-muted">Text</h3>
        ${skeleton()} ${skeleton()} ${skeleton({ class: 'w-1/2' })}
      </div>
      <div class="sb-stack w-full max-w-sm">
        <h3 class="sb-heading text-sm text-text-muted">Block</h3>
        ${skeleton({ shape: 'block' })} ${skeleton({ shape: 'block', class: 'h-40' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">Circle</h3>
        <div class="sb-cluster">
          ${skeleton({ shape: 'circle' })} ${skeleton({ shape: 'circle', class: 'h-12 w-12' })}
        </div>
      </div>
      <div class="sb-stack w-full max-w-sm">
        <h3 class="sb-heading text-sm text-text-muted">Composed: a list row</h3>
        <div class="sb-cluster">
          ${skeleton({ shape: 'circle' })}
          <div class="sb-stack">${skeleton({ class: 'w-1/2' })} ${skeleton()}</div>
        </div>
      </div>
      <div class="sb-stack w-full max-w-sm">
        <h3 class="sb-heading text-sm text-text-muted">As an element</h3>
        <div class="sb-cluster">
          <sb-skeleton shape="circle"></sb-skeleton>
          <div class="sb-stack">
            <sb-skeleton root-class="w-1/2"></sb-skeleton>
            <sb-skeleton></sb-skeleton>
          </div>
        </div>
      </div>
    </div>`;
  },
};
