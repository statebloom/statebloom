// Pagination rendering: localisable visible Previous/Next text and the zero-page state.
import { render } from '@statebloom/view';
import { afterEach, describe, expect, it } from 'vitest';
import { pagination, type PaginationOptions } from './pagination.js';

afterEach(() => document.body.replaceChildren());

const mount = (options: PaginationOptions): HTMLElement => {
  const c = document.createElement('div');
  document.body.append(c);
  render(pagination(options), c);
  return c;
};
const byName = (c: HTMLElement, name: string): HTMLButtonElement | undefined =>
  [...c.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name);

describe('pagination — visible Previous/Next text', () => {
  it('nextPage and previousPage alone are both the accessible name and the visible text', () => {
    const c = mount({
      messages: { nextPage: 'Suivant', previousPage: 'Précédent' },
      page: 2,
      pageCount: 5,
    });
    expect(byName(c, 'Précédent')?.textContent?.trim()).toBe('Précédent');
    expect(byName(c, 'Suivant')?.textContent?.trim()).toBe('Suivant');
  });

  it('next and previous set the visible text independently of the name', () => {
    const c = mount({
      messages: {
        next: 'Suiv.',
        nextPage: 'Page suivante',
        previous: 'Préc.',
        previousPage: 'Page précédente',
      },
      page: 2,
      pageCount: 5,
    });
    expect(byName(c, 'Page précédente')?.textContent?.trim()).toBe('Préc.');
    expect(byName(c, 'Page suivante')?.textContent?.trim()).toBe('Suiv.');
  });

  it('keeps the English defaults when nothing is passed', () => {
    const c = mount({ page: 2, pageCount: 5 });
    expect(byName(c, 'Previous page')?.textContent?.trim()).toBe('Previous');
    expect(byName(c, 'Next page')?.textContent?.trim()).toBe('Next');
  });
});

describe('pagination — zero pages', () => {
  it('pageCount 0 renders no "of 0" and marks both controls aria-disabled', () => {
    const c = mount({ page: 1, pageCount: 0 });
    expect(c.textContent).not.toContain('of 0');
    expect(c.querySelector('[data-pagination-compact]')).toBeNull();
    expect(byName(c, 'Previous page')?.getAttribute('aria-disabled')).toBe('true');
    expect(byName(c, 'Next page')?.getAttribute('aria-disabled')).toBe('true');
  });

  it('still shows "Page N of M" when there are pages', () => {
    const c = mount({ page: 2, pageCount: 5 });
    expect(c.querySelector('[data-pagination-compact]')?.textContent?.trim()).toBe('Page 2 of 5');
  });

  it('a stale page is clamped for display and onPageChange is not called to correct it', () => {
    const calls: number[] = [];
    const c = mount({ page: 9, pageCount: 3, onPageChange: ({ page }) => calls.push(page) });
    expect(c.querySelector('[data-pagination-compact]')?.textContent?.trim()).toBe('Page 3 of 3');
    expect(calls).toEqual([]);
  });
});

describe('pagination — a text without a label (#399)', () => {
  const namesOf = (c: HTMLElement): Array<string | null> => {
    const buttons = [...c.querySelectorAll('button')];
    return [buttons[0]!, buttons.at(-1)!].map((button) => button.getAttribute('aria-label'));
  };

  it('names Previous and Next by their visible words', () => {
    const c = mount({ messages: { next: 'Older', previous: 'Newer' }, page: 2, pageCount: 5 });
    expect(namesOf(c)).toEqual(['Newer', 'Older']);
  });

  it('keeps the default names for symbols', () => {
    const c = mount({ messages: { next: '›', previous: '‹' }, page: 2, pageCount: 5 });
    expect(namesOf(c)).toEqual(['Previous page', 'Next page']);
  });
});
