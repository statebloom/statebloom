import { definePagination, pagination } from '@statebloom/ui/pagination';
import { html, signal } from '@statebloom/view/view';
import { live } from '../live.js';
import type { GallerySection } from '../section.js';

function paged(initial: number, pageCount: number, label: string): HTMLElement {
  const page = signal(initial);
  return live(() =>
    pagination({
      label,
      onPageChange: (detail) => page.set(detail.page),
      page: page(),
      pageCount,
    })
  );
}

/** `<sb-pagination>` in a host that owns the page and listens for `page-change`. */
function pagedElement(initial: number, pageCount: number, label: string): HTMLElement {
  const element = document.createElement('sb-pagination');
  Object.assign(element, { label, page: initial, pageCount });
  element.addEventListener('page-change', (event) => {
    element.page = event.detail.page;
  });
  return element;
}

export const section: GallerySection = {
  id: 'pagination',
  title: 'Pagination',
  group: 'Navigation',
  module: '@statebloom/ui/pagination',
  summary:
    'Previous, numbered pages and Next for a caller-owned page, which switches to "Page N of M" in a narrow container.',
  keys: [
    {
      keys: 'Tab / Shift+Tab',
      action: 'Move to the next or previous page button; each is a tab stop.',
    },
    { keys: 'Enter or Space', action: 'Go to the focused page, or to the previous or next page.' },
  ],
  render: () => {
    definePagination(); // registers <sb-pagination>
    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">First page of 12</h3>
        ${paged(1, 12, 'Pagination, first page')}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Middle page of 12</h3>
        ${paged(6, 12, 'Pagination, middle page')}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Last page of 12</h3>
        ${paged(12, 12, 'Pagination, last page')}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Few pages</h3>
        ${paged(2, 4, 'Pagination, few pages')}
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">Narrow container</h3>
        <div class="gallery-narrow">${paged(3, 12, 'Pagination, narrow')}</div>
      </div>
      <div class="gallery-stack">
        <h3 class="gallery-label">As an element</h3>
        ${pagedElement(6, 12, 'Pagination, element')}
      </div>
    </div>`;
  },
};
