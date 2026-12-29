import { badge } from '@statebloom/ui/badge';
import { dataList, defineDataList } from '@statebloom/ui/data-list';
import { html } from '@statebloom/view';
import type { GallerySection } from '../section.js';

const ITEMS = [
  { term: 'Name', values: ['Maya Okafor'] },
  { term: 'Status', values: [badge({ tone: 'success' }, 'Active')] },
  { term: 'Phone', values: ['+1 555-0100', '+1 555-0101'] },
  { term: 'Email', values: ['maya@example.com'] },
  { term: 'Team', values: ['Research'] },
];

export const section: GallerySection = {
  id: 'data-list',
  title: 'Data list',
  group: 'Data display',
  module: '@statebloom/ui/data-list',
  summary:
    'A key/value definition list with one or more values per term; it uses two columns once its container is wide enough.',
  render: () => {
    defineDataList(); // registers <sb-data-list>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Wide container</h3>
        ${dataList({ items: ITEMS })}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Narrow container</h3>
        <div class="sb:w-full sb:max-w-sm">${dataList({ items: ITEMS.slice(0, 3) })}</div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        <sb-data-list .items=${ITEMS}></sb-data-list>
      </div>
    </div>`;
  },
};
