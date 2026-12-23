import { badge } from '@statebloom/ui/badge';
import { button } from '@statebloom/ui/button';
import { defineAvatar, type AvatarConfiguration } from '@statebloom/ui/avatar';
import { defineItem, item } from '@statebloom/ui/item';
import { html } from '@statebloom/view/view';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'item',
  title: 'Item',
  group: 'Data display',
  module: '@statebloom/ui/item',
  summary:
    'A list row with optional media, a title, a description and trailing actions; it stacks when its container is narrow.',
  render: () => {
    defineItem(); // registers <sb-item>
    defineAvatar(); // registers <sb-avatar>, used as the media
    const avatar = (configuration: AvatarConfiguration) =>
      html`<sb-avatar .configuration=${configuration}></sb-avatar>`;
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Title only</h3>
        ${item({ title: 'Quarterly report' })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Media, title and description</h3>
        ${item({
          description: 'Owns the release checklist.',
          media: avatar({ initials: 'MO', size: 'sm' }),
          title: 'Maya Okafor',
        })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">With actions</h3>
        ${item({
          actions: html`${badge({ tone: 'success' }, 'Active')}
          ${button({ size: 'sm', variant: 'outline' }, 'Edit')}`,
          description: 'Last updated yesterday.',
          media: avatar({ initials: 'RT', size: 'sm' }),
          title: 'Research team',
        })}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Heading as title, in a narrow container</h3>
        <div class="gallery-narrow">
          ${item({
            actions: button({ size: 'sm', variant: 'ghost' }, 'Open'),
            description: 'A title that is long enough to be cut off by the available width.',
            media: avatar({ initials: 'CS', size: 'sm' }),
            title: html`<h4 class="font-semibold text-app-fg truncate">
              Annual calibration summary for the northern facility
            </h4>`,
          })}
        </div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        <sb-item
          .configuration=${{
            actions: button({ size: 'sm', variant: 'outline' }, 'Edit'),
            description: 'Last updated yesterday.',
            media: avatar({ initials: 'RT', size: 'sm' }),
            title: 'Research team',
          }}
        ></sb-item>
      </div>
    </div>`;
  },
};
