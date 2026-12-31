// a11y + rendering coverage for the generic Pagination primitive. The pure page-list algorithm
// (`paginationRange`) has its own exhaustive, DOM-free coverage in ./pagination.test.ts; this file
// asserts the DOM/ARIA contract: the `<nav>` landmark, `aria-current="page"` on exactly the current
// page button, prev/next disabled state at the ends, click wiring, the ellipsis's non-interactive
// shape, and calm (non-coercive, "!"-free) default copy (AC3).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@statebloom/view';
import { pagination } from './pagination.js';

let container: HTMLDivElement;

function mount(node: unknown): HTMLElement {
  container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container.firstElementChild as HTMLElement;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('pagination — landmark semantics', () => {
  it('renders inside a <nav> landmark with a default accessible name', () => {
    const el = mount(pagination({ page: 3, pageCount: 10 }));
    expect(el.tagName).toBe('NAV');
    expect(el.getAttribute('aria-label')).toBe('Pagination');
  });

  it('accepts a caller-supplied nav label', () => {
    const el = mount(pagination({ page: 1, pageCount: 5, label: 'Search results pages' }));
    expect(el.getAttribute('aria-label')).toBe('Search results pages');
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(
      mount(pagination({ page: 1, pageCount: 5, testId: 'gallery.pagination' })).getAttribute(
        'data-testid'
      )
    ).toBe('gallery.pagination');
    expect(mount(pagination({ page: 1, pageCount: 5 })).hasAttribute('data-testid')).toBe(false);
  });

  it('lists page items inside a <ul>/<li> structure', () => {
    const el = mount(pagination({ page: 1, pageCount: 5 }));
    const list = el.querySelector('ul');
    expect(list).not.toBeNull();
    expect(list?.querySelectorAll('li').length).toBeGreaterThan(0);
  });
});

describe('pagination — aria-current on exactly the current page', () => {
  it('marks only the current page button aria-current="page"', () => {
    const el = mount(pagination({ page: 5, pageCount: 10 }));
    const current = el.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent?.trim()).toBe('5');
    expect([...el.querySelectorAll('[data-current]')]).toEqual([...current]);
  });

  it('non-current page buttons carry no aria-current attribute at all', () => {
    const el = mount(pagination({ page: 5, pageCount: 10 }));
    const pageButtons = [...el.querySelectorAll('button')].filter((btn) =>
      /^\d+$/.test(btn.textContent?.trim() ?? '')
    );
    const nonCurrent = pageButtons.filter((btn) => btn.textContent?.trim() !== '5');
    expect(nonCurrent.length).toBeGreaterThan(0);
    for (const btn of nonCurrent) {
      expect(btn.hasAttribute('aria-current')).toBe(false);
    }
  });
});

describe('pagination — prev/next disabled state at the ends', () => {
  const ariaDisabled = (el: HTMLElement | null | undefined): string | null | undefined =>
    el?.getAttribute('aria-disabled');

  it('marks Previous aria-disabled on page 1, and not otherwise', () => {
    const first = mount(pagination({ page: 1, pageCount: 10 }));
    const prevOnFirst = first.querySelector<HTMLButtonElement>('[aria-label="Previous page"]');
    expect(ariaDisabled(prevOnFirst)).toBe('true');

    const middle = mount(pagination({ page: 5, pageCount: 10 }));
    const prevOnMiddle = middle.querySelector<HTMLButtonElement>('[aria-label="Previous page"]');
    expect(ariaDisabled(prevOnMiddle)).toBeNull();
  });

  it('marks Next aria-disabled on the last page, and not otherwise', () => {
    const last = mount(pagination({ page: 10, pageCount: 10 }));
    const nextOnLast = last.querySelector<HTMLButtonElement>('[aria-label="Next page"]');
    expect(ariaDisabled(nextOnLast)).toBe('true');

    const middle = mount(pagination({ page: 5, pageCount: 10 }));
    const nextOnMiddle = middle.querySelector<HTMLButtonElement>('[aria-label="Next page"]');
    expect(ariaDisabled(nextOnMiddle)).toBeNull();
  });

  it.each([
    [1, 'Previous page'],
    [3, 'Next page'],
  ])('on page %i of 3 only "%s" carries data-disabled', (page, name) => {
    const el = mount(pagination({ page, pageCount: 3 }));
    const marked = [...el.querySelectorAll('[data-disabled]')];
    expect(marked.map((button) => button.getAttribute('aria-label'))).toEqual([name]);
  });

  it('keeps the end controls focusable: aria-disabled, never the native disabled attribute', () => {
    const el = mount(pagination({ page: 1, pageCount: 1 }));
    for (const name of ['Previous page', 'Next page']) {
      const button = el.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
      expect(button.disabled).toBe(false);
      button.focus();
      expect(document.activeElement).toBe(button);
    }
  });

  it('accepts caller-supplied prev/next labels', () => {
    const el = mount(
      pagination({
        messages: { nextPage: 'Later page', previousPage: 'Earlier page' },
        page: 1,
        pageCount: 10,
      })
    );
    expect(el.querySelector('[aria-label="Earlier page"]')).not.toBeNull();
    expect(el.querySelector('[aria-label="Later page"]')).not.toBeNull();
  });
});

describe('pagination — click wiring calls onPageChange with the right number', () => {
  it('clicking a page button reports that page', () => {
    const onPageChange = vi.fn();
    const el = mount(pagination({ page: 1, pageCount: 10, onPageChange }));
    const pageThree = [...el.querySelectorAll('button')].find(
      (btn) => btn.textContent?.trim() === '3'
    );
    expect(pageThree).toBeDefined();
    pageThree?.click();
    expect(onPageChange).toHaveBeenCalledWith({ page: 3 }, expect.any(MouseEvent));
  });

  it('clicking Previous reports page - 1', () => {
    const onPageChange = vi.fn();
    const el = mount(pagination({ page: 5, pageCount: 10, onPageChange }));
    el.querySelector<HTMLButtonElement>('[aria-label="Previous page"]')?.click();
    expect(onPageChange).toHaveBeenCalledWith({ page: 4 }, expect.any(MouseEvent));
  });

  it('clicking Next reports page + 1', () => {
    const onPageChange = vi.fn();
    const el = mount(pagination({ page: 5, pageCount: 10, onPageChange }));
    el.querySelector<HTMLButtonElement>('[aria-label="Next page"]')?.click();
    expect(onPageChange).toHaveBeenCalledWith({ page: 6 }, expect.any(MouseEvent));
  });

  it('a disabled Previous/Next never fires a click handler', () => {
    const onPageChange = vi.fn();
    const first = mount(pagination({ page: 1, pageCount: 10, onPageChange }));
    first.querySelector<HTMLButtonElement>('[aria-label="Previous page"]')?.click();
    const last = mount(pagination({ page: 10, pageCount: 10, onPageChange }));
    last.querySelector<HTMLButtonElement>('[aria-label="Next page"]')?.click();
    expect(onPageChange).not.toHaveBeenCalled();
  });
});

describe('pagination — ellipsis is non-interactive, not a button', () => {
  it('renders the ellipsis as a non-button, aria-hidden element', () => {
    const el = mount(pagination({ page: 5, pageCount: 20, siblingCount: 1 }));
    const ellipsisEls = [...el.querySelectorAll('[aria-hidden="true"]')].filter(
      (node) => node.textContent?.trim() === '…'
    );
    expect(ellipsisEls.length).toBeGreaterThan(0);
    for (const node of ellipsisEls) {
      expect(node.tagName).not.toBe('BUTTON');
    }
    // No button anywhere carries the ellipsis text.
    const ellipsisButtons = [...el.querySelectorAll('button')].filter(
      (btn) => btn.textContent?.trim() === '…'
    );
    expect(ellipsisButtons).toHaveLength(0);
  });
});

describe('pagination — page button accessible labels', () => {
  it('defaults each page button label to "Page N"', () => {
    const el = mount(pagination({ page: 1, pageCount: 5 }));
    const pageTwo = el.querySelector('[aria-label="Page 2"]');
    expect(pageTwo).not.toBeNull();
    expect(pageTwo?.textContent?.trim()).toBe('2');
  });

  it('accepts a caller-supplied pageLabel function', () => {
    const el = mount(
      pagination({ page: 1, pageCount: 5, pageLabel: (p) => `Go to results page ${p}` })
    );
    expect(el.querySelector('[aria-label="Go to results page 2"]')).not.toBeNull();
  });
});

describe('pagination — calm, non-coercive default copy', () => {
  it('contains no "!" anywhere in the default-copy render', () => {
    const el = mount(pagination({ page: 5, pageCount: 20 }));
    expect(el.textContent ?? '').not.toContain('!');
    expect(el.getAttribute('aria-label') ?? '').not.toContain('!');
    for (const node of el.querySelectorAll('[aria-label]')) {
      expect(node.getAttribute('aria-label') ?? '').not.toContain('!');
    }
  });

  it('every default label is a neutral description, not an urgency cue', () => {
    const el = mount(pagination({ page: 1, pageCount: 10 }));
    expect(el.getAttribute('aria-label')).toBe('Pagination');
    expect(el.querySelector('[aria-label="Previous page"]')).not.toBeNull();
    expect(el.querySelector('[aria-label="Next page"]')).not.toBeNull();
  });
});

// At a narrow container width the numbered page range is hidden (via CSS container query, never JS)
// in favor of a compact "Page N of M" text, while Previous/Next stay unconditionally rendered. Both
// the numbered-range group and the compact group are always present in the DOM (jsdom has no layout
// engine, so no automated check in this repository asserts real container-query visibility); this
// file asserts the markup/ARIA contract CSS switches between.
describe('pagination — compact current-page context at narrow container widths', () => {
  it('renders both a numbered-range group and a compact current-page group', () => {
    const el = mount(pagination({ page: 3, pageCount: 10 }));
    expect(el.querySelector('[data-pagination-range]')).not.toBeNull();
    expect(el.querySelector('[data-pagination-compact]')).not.toBeNull();
  });

  it('the compact group defaults to "Page {page} of {pageCount}" and is not an interactive control', () => {
    const el = mount(pagination({ page: 3, pageCount: 10 }));
    const compact = el.querySelector('[data-pagination-compact]');
    expect(compact?.textContent?.trim()).toBe('Page 3 of 10');
    expect(compact?.tagName).not.toBe('BUTTON');
    expect(compact?.querySelector('button')).toBeNull();
  });

  it('accepts a caller-supplied, framework-neutral compactPageLabel', () => {
    const el = mount(
      pagination({
        page: 2,
        pageCount: 5,
        compactPageLabel: (page, pageCount) => `Result page ${page} of ${pageCount}`,
      })
    );
    expect(el.querySelector('[data-pagination-compact]')?.textContent?.trim()).toBe(
      'Result page 2 of 5'
    );
  });

  it('the compact label tracks first, middle, and last pages, and small/large page counts', () => {
    const cases: Array<{ page: number; pageCount: number }> = [
      { page: 1, pageCount: 3 },
      { page: 2, pageCount: 3 },
      { page: 3, pageCount: 3 },
      { page: 1, pageCount: 200 },
      { page: 100, pageCount: 200 },
      { page: 200, pageCount: 200 },
    ];
    for (const { page, pageCount } of cases) {
      const el = mount(pagination({ page, pageCount }));
      expect(el.querySelector('[data-pagination-compact]')?.textContent?.trim()).toBe(
        `Page ${page} of ${pageCount}`
      );
    }
  });

  it('the numbered-range group still contains the current page button, marked aria-current', () => {
    const el = mount(pagination({ page: 5, pageCount: 10 }));
    const rangeItems = [...el.querySelectorAll('[data-pagination-range]')];
    expect(rangeItems.length).toBeGreaterThan(0);
    const current = rangeItems
      .map((item) => item.querySelector('[aria-current="page"]'))
      .find((node): node is Element => node !== null);
    expect(current?.textContent?.trim()).toBe('5');
  });

  it('the compact label never contains "!"', () => {
    const el = mount(pagination({ page: 5, pageCount: 20 }));
    expect(el.querySelector('[data-pagination-compact]')?.textContent ?? '').not.toContain('!');
  });

  it('the responsive swap is expressed with a container query, not a viewport media query class', () => {
    // Design policy (guides/design-system-authoring.md §2.4): primitives respond to their
    // own container, not the viewport, so they behave correctly wherever they're placed.
    const el = mount(pagination({ page: 3, pageCount: 10 }));
    expect(el.className).toContain('sb:@container');
    const range = el.querySelector('[data-pagination-range]');
    const compact = el.querySelector('[data-pagination-compact]');
    // `@sb-sm:` is a container variant (the `--container-sb-sm` token), not a viewport breakpoint.
    expect(range?.className ?? '').toMatch(/(?:^|\s)(?:sb:)?@sb-sm:list-item(?:\s|$)/);
    expect(compact?.className ?? '').toMatch(/(?:^|\s)(?:sb:)?@sb-sm:hidden(?:\s|$)/);
  });
});
