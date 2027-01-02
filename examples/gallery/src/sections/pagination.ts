import { definePagination, pagination } from '@statebloom/ui/pagination';
import { html, signal } from '@statebloom/view';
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

/** `<sb-pagination>`, which goes to the chosen page itself. */
function pagedElement(initial: number, pageCount: number, label: string): HTMLElement {
  const element = document.createElement('sb-pagination');
  return Object.assign(element, { label, page: initial, pageCount });
}

export const section: GallerySection = {
  id: 'pagination',
  title: 'Pagination',
  group: 'Navigation',
  module: '@statebloom/ui/pagination',
  summary:
    'Previous, numbered pages and Next for a caller-owned page, which switches to "Page N of M" in a narrow container. Or the links the page wrote.',
  keys: [
    {
      keys: 'Tab / Shift+Tab',
      action: 'Move to the next or previous page button or link; each is a tab stop.',
    },
    {
      keys: 'Enter or Space',
      action: 'Go to the focused page, or to the previous or next page. A link takes Enter.',
    },
  ],
  render: () => {
    definePagination(); // registers <sb-pagination>
    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">First page of 12</h3>
        ${paged(1, 12, 'Pagination, first page')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Middle page of 12</h3>
        ${paged(6, 12, 'Pagination, middle page')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Last page of 12</h3>
        ${paged(12, 12, 'Pagination, last page')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Few pages</h3>
        ${paged(2, 4, 'Pagination, few pages')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Narrow container</h3>
        <div class="sb:w-full sb:max-w-sm">${paged(3, 12, 'Pagination, narrow')}</div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">As an element</h3>
        ${pagedElement(6, 12, 'Pagination, element')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Written links</h3>
        <sb-pagination>
          <nav aria-label="Pagination, written">
            <ul>
              <li><a href="#pagination-1" rel="prev" aria-label="Previous page">Previous</a></li>
              <li><a href="#pagination-1">1</a></li>
              <li><a href="#pagination-2" aria-current="page">2</a></li>
              <li><a href="#pagination-3">3</a></li>
              <li><a href="#pagination-3" rel="next" aria-label="Next page">Next</a></li>
            </ul>
          </nav>
        </sb-pagination>
      </div>
    </div>`;
  },
};
