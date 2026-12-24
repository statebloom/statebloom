import { button } from '@statebloom/ui/button';
import { defineEmptyState, emptyState } from '@statebloom/ui/emptyState';
import { html } from '@statebloom/view/view';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'empty-state',
  title: 'Empty state',
  group: 'Feedback',
  module: '@statebloom/ui/emptyState',
  summary:
    'A dashed box for a view with no data: a title, an optional description and an optional action, with a configurable heading level.',
  render: () => {
    defineEmptyState(); // registers <sb-empty-state>
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Large, with description and action</h3>
        ${emptyState({
          action: button({ variant: 'primary' }, 'Add a member'),
          description: 'Members you invite appear here. You can add as many as you need.',
          headingLevel: 4,
          title: 'No members yet',
        })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Large, title only</h3>
        ${emptyState({ headingLevel: 4, title: 'Nothing to show' })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Small</h3>
        ${emptyState({ headingLevel: 4, size: 'sm', title: 'No crews assigned' })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Small, with description and action, heading level 5</h3>
        ${emptyState({
          action: button({ size: 'sm', variant: 'outline' }, 'Clear filters'),
          description: 'No results match the current filters.',
          headingLevel: 5,
          size: 'sm',
          title: 'No matches',
        })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        <sb-empty-state
          .configuration=${{
            action: button({ size: 'sm', variant: 'outline' }, 'Reset the search'),
            description: 'No project has this name.',
            headingLevel: 4,
            size: 'sm',
            title: 'No projects found',
          }}
        ></sb-empty-state>
      </div>
    </div>`;
  },
};
