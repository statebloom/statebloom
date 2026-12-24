// `<sb-pagination>` and `<sb-breadcrumb>` with real input, in a host that owns the page.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineBreadcrumb } from './breadcrumb.js';
import { mountElement } from './elements.test.support.js';
import { definePagination } from './pagination.js';

beforeAll(() => {
  defineBreadcrumb();
  definePagination();
});
afterEach(() => document.body.replaceChildren());

describe('<sb-pagination>', () => {
  it('reports the chosen page and shows it once the host sets it, with focus kept', async () => {
    const onPageChange = vi.fn();
    const element = mountElement('sb-pagination', { onPageChange, page: 6, pageCount: 12 });
    const pages: number[] = [];
    element.addEventListener('page-change', (event) => pages.push(event.detail.page));
    const current = (): string =>
      element.querySelector('[aria-current="page"]')!.textContent.trim();
    const seven = element.querySelector<HTMLButtonElement>('[aria-label="Page 7"]')!;
    seven.focus();
    await userEvent.keyboard('{Enter}');
    expect(onPageChange.mock.calls).toEqual([[7]]);
    expect(pages).toEqual([7]);
    expect(current()).toBe('6');
    element.configuration = { page: 7, pageCount: 12 };
    expect(current()).toBe('7');
    expect(document.activeElement).toBe(seven);
  });
});

describe('<sb-breadcrumb>', () => {
  it('lets a listener on the tag take over a crumb’s navigation', async () => {
    const onClick = vi.fn();
    const element = mountElement('sb-breadcrumb', {
      items: [
        { href: '#from-crumb', label: 'Home', onClick },
        { href: '#here', label: 'Reports' },
      ],
    });
    const routed: string[] = [];
    element.addEventListener('click', (event) => {
      const link = (event.target as Element).closest('a');
      if (link === null) return;
      event.preventDefault();
      routed.push(link.hash);
    });
    await userEvent.click(element.querySelector('a')!);
    await userEvent.click(element.querySelector('[aria-current="page"]')!);
    expect(routed).toEqual(['#from-crumb']);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(location.hash).not.toBe('#from-crumb');
  });
});
