import { button, buttonClass } from '@statebloom/ui/button';
import { defineEmptyState, emptyState } from '@statebloom/ui/empty-state';
import { html } from '@statebloom/view';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'empty-state',
  title: 'Empty state',
  group: 'Feedback',
  module: '@statebloom/ui/empty-state',
  summary:
    'A dashed box for a view with no data: a title, an optional description and an optional action, with a configurable heading level. Or a box around the lines the page wrote.',
  render: () => {
    defineEmptyState(); // registers <sb-empty-state>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Large, with description and action</h3>
        ${emptyState({
          action: button({ variant: 'primary' }, 'Add a member'),
          description: 'Members you invite appear here. You can add as many as you need.',
          headingLevel: 4,
          heading: 'No members yet',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Large, title only</h3>
        ${emptyState({ headingLevel: 4, heading: 'Nothing to show' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Small</h3>
        ${emptyState({ headingLevel: 4, size: 'sm', heading: 'No crews assigned' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">
          Small, with description and action, heading level 5
        </h3>
        ${emptyState({
          action: button({ size: 'sm', variant: 'outline' }, 'Clear filters'),
          description: 'No results match the current filters.',
          headingLevel: 5,
          size: 'sm',
          heading: 'No matches',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <sb-empty-state
          heading="No projects found"
          description="No project has this name."
          heading-level="4"
          size="sm"
          .action=${button({ size: 'sm', variant: 'outline' }, 'Reset the search')}
        ></sb-empty-state>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Written lines</h3>
        <sb-empty-state size="sm">
          <h4 data-empty-state-heading>No invoices yet</h4>
          <p data-empty-state-description>An invoice appears here when it is sent.</p>
          <div data-empty-state-action>
            <a class=${buttonClass({ size: 'sm', variant: 'outline' })} href="#empty-state"
              >Create an invoice</a
            >
          </div>
        </sb-empty-state>
      </div>
    </div>`;
  },
};
