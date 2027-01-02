import { badge } from '@statebloom/ui/badge';
import { button } from '@statebloom/ui/button';
import { avatar } from '@statebloom/ui/avatar';
import { defineItem, item } from '@statebloom/ui/item';
import { html } from '@statebloom/view';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'item',
  title: 'Item',
  group: 'Data display',
  module: '@statebloom/ui/item',
  summary:
    'A list row with optional media, a heading, a description and trailing actions; it stacks when its container is narrow. Or a row around the lines the page wrote.',
  render: () => {
    defineItem(); // registers <sb-item>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Heading only</h3>
        ${item({ heading: 'Quarterly report' })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Media, heading and description</h3>
        ${item({
          description: 'Owns the release checklist.',
          media: avatar({ initials: 'MO', size: 'sm' }),
          heading: 'Maya Okafor',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">With actions</h3>
        ${item({
          actions: html`${badge({ tone: 'success' }, 'Active')}
          ${button({ size: 'sm', variant: 'outline' }, 'Edit')}`,
          description: 'Last updated yesterday.',
          media: avatar({ initials: 'RT', size: 'sm' }),
          heading: 'Research team',
        })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">
          A heading element, in a narrow container
        </h3>
        <div class="sb:w-full sb:max-w-sm">
          ${item({
            actions: button({ size: 'sm', variant: 'ghost' }, 'Open'),
            description: 'A title that is long enough to be cut off by the available width.',
            media: avatar({ initials: 'CS', size: 'sm' }),
            heading: html`<h4 class="sb:font-semibold sb:text-app-fg gallery-truncate">
              Annual calibration summary for the northern facility
            </h4>`,
          })}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <sb-item
          heading="Research team"
          description="Last updated yesterday."
          .actions=${button({ size: 'sm', variant: 'outline' }, 'Edit')}
          .media=${avatar({ initials: 'RT', size: 'sm' })}
        ></sb-item>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Written lines</h3>
        <sb-item>
          <div data-item-media>${avatar({ initials: 'WR', size: 'sm' })}</div>
          <h4 data-item-heading>Weekly reconciliation of the regional accounts</h4>
          <p data-item-description>Sent to the finance team every Friday.</p>
          <div data-item-actions>
            ${badge({ tone: 'success' }, 'Sent')}<a href="#item">Open the report</a>
          </div>
        </sb-item>
      </div>
    </div>`;
  },
};
