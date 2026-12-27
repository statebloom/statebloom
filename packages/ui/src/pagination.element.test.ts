// `<sb-pagination>` and `<sb-breadcrumb>` with real input.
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
  const current = (element: HTMLElement): string =>
    element.querySelector('[aria-current="page"]')!.textContent.trim();

  it('shows the page the user chose, from HTML alone, with focus kept', async () => {
    document.body.innerHTML = '<sb-pagination page="6" page-count="12"></sb-pagination>';
    const element = document.body.querySelector('sb-pagination')!;
    const heard: Array<readonly [detail: number, page: number | undefined]> = [];
    element.addEventListener('page-change', (event) =>
      heard.push([event.detail.page, element.page])
    );
    expect(current(element)).toBe('6');
    const seven = element.querySelector<HTMLButtonElement>('[aria-label="Page 7"]')!;
    seven.focus();
    await userEvent.keyboard('{Enter}');
    await element.updateComplete;
    expect(heard).toEqual([[7, 7]]);
    expect(current(element)).toBe('7');
    expect(document.activeElement).toBe(seven);
  });

  it('applies a write of the page, also the one the host wrote last', async () => {
    const element = mountElement('sb-pagination', { page: 6, pageCount: 12 });
    const heard = vi.fn();
    element.addEventListener('page-change', heard);
    element.addEventListener('page-change', () => (element.page = 6), { once: true });
    await userEvent.click(element.querySelector('[aria-label="Next page"]')!);
    await element.updateComplete;
    expect(current(element)).toBe('6');
    await userEvent.click(element.querySelector('[aria-label="Next page"]')!);
    element.setAttribute('page', '2');
    await element.updateComplete;
    expect(current(element)).toBe('2');
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('<sb-breadcrumb>', () => {
  const items = [
    { href: '#from-crumb', label: 'Home' },
    { href: '#here', label: 'Reports' },
  ];

  it('reports a followed crumb, and cancelling the event stops the link', async () => {
    const element = mountElement('sb-breadcrumb', { items });
    const heard: number[] = [];
    element.addEventListener('item-activate', (event) => {
      heard.push(event.detail.index);
      event.preventDefault();
    });
    const link = element.querySelector('a')!;
    await userEvent.click(link);
    link.focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(element.querySelector('[aria-current="page"]')!);
    expect(heard).toEqual([0, 0]);
    expect(location.hash).not.toBe('#from-crumb');
  });

  it('leaves a modified or middle click to the browser', () => {
    const element = mountElement('sb-breadcrumb', { items });
    const heard = vi.fn();
    element.addEventListener('item-activate', heard);
    const link = element.querySelector('a')!;
    const prevented: boolean[] = [];
    // Heard after the crumb's own listener; keeps the runner from opening a tab.
    element.addEventListener('click', (event) => {
      prevented.push(event.defaultPrevented);
      event.preventDefault();
    });
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
    }
    expect(heard).not.toHaveBeenCalled();
    expect(prevented).toEqual([false, false, false, false]);
  });
});
