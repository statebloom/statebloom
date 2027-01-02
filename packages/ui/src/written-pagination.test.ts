// `sb-pagination` around links the author wrote (ADR-0041 §4, #1196): the links stay where they are,
// and the element adds no page of its own. `pagination.browser.test.ts` follows them without scripts.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadStyles } from './elements.test.support.js';
import { definePagination } from './pagination.js';

beforeAll(async () => {
  definePagination();
  await loadStyles();
});
afterEach(() => document.body.replaceChildren());

const LINKS = `<nav aria-label="Results pages"><ul>
  <li><a rel="prev">Previous</a></li>
  <li><a href="#page-1" aria-current="page">1</a></li>
  <li><a href="#page-2">2</a></li>
  <li><a rel="next" href="#page-2">Next</a></li>
</ul></nav>`;

const settle = (): Promise<void> => new Promise((done) => setTimeout(done));

async function write(attributes = '', children = LINKS): Promise<HTMLElement> {
  document.body.innerHTML = `<sb-pagination ${attributes}>${children}</sb-pagination>`;
  await settle();
  return document.body.querySelector('sb-pagination')!;
}

const link = (element: HTMLElement, text: string): HTMLAnchorElement =>
  [...element.querySelectorAll('a')].find((a) => a.textContent === text)!;
const marked = (element: HTMLElement): string[] =>
  [...element.querySelectorAll('[data-current]')].map((a) => a.textContent);

describe('<sb-pagination> around written links', () => {
  it('leaves the links in place, shows each once and marks the current one', async () => {
    document.body.innerHTML = `<div>${LINKS}</div>`;
    const nav = document.body.querySelector('nav')!;
    const links = [...nav.querySelectorAll('a')];
    const element = document.createElement('sb-pagination');
    element.append(nav);
    document.body.replaceChildren(element);
    await settle();
    expect([...element.childNodes]).toEqual([nav]);
    expect([...element.querySelectorAll('a, button')]).toEqual(links);
    expect(links.every((a) => !a.hasAttribute('class'))).toBe(true);
    expect(marked(element)).toEqual(['1']);
  });

  it('looks like a row of small buttons', async () => {
    const element = await write();
    const [previous, one, two] = ['Previous', '1', '2'].map((text) =>
      getComputedStyle(link(element, text))
    );
    expect(two!.minHeight).toBe('32px');
    expect(two!.textDecorationLine).toBe('none');
    expect(two!.borderTopWidth).toBe('1px');
    expect(one!.backgroundColor).not.toBe(two!.backgroundColor);
    expect(previous!.borderTopWidth).toBe('0px');
    expect(previous!.opacity).toBe('0.5');
    const tops = [...element.querySelectorAll('a')].map((a) => a.getBoundingClientRect().top);
    expect(new Set(tops).size).toBe(1);
  });

  it('follows a host that moves the current page, and comes to rest', async () => {
    const element = await write();
    link(element, '1').removeAttribute('aria-current');
    link(element, '2').setAttribute('aria-current', 'page');
    await settle();
    expect(marked(element)).toEqual(['2']);
    const seen = vi.fn();
    const observer = new MutationObserver(seen);
    observer.observe(element, { attributes: true, childList: true, subtree: true });
    await settle();
    observer.disconnect();
    expect(seen).not.toHaveBeenCalled();
  });

  it('takes links a host adds, and lets it remove its own', async () => {
    const element = await write();
    const list = element.querySelector('ul')!;
    link(element, '1').parentElement!.remove();
    link(element, 'Previous').parentElement!.remove();
    const item = document.createElement('li');
    item.innerHTML = '<a href="#page-3" aria-current="page">3</a>';
    list.append(item);
    await settle();
    expect(marked(element)).toEqual(['3']);
    expect(element.querySelectorAll('button')).toHaveLength(0);
  });

  it('gives its buttons up for links that arrive later', async () => {
    const element = await write('page="1" page-count="2"', '');
    expect(element.querySelectorAll('button')).not.toHaveLength(0);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    element.insertAdjacentHTML('beforeend', LINKS);
    await settle();
    warn.mockRestore();
    expect(element.querySelectorAll('button')).toHaveLength(0);
    expect(element.querySelectorAll('nav')).toHaveLength(1);
  });

  it('leaves the click to the browser and fires no page-change', async () => {
    const element = await write();
    const heard = vi.fn();
    element.addEventListener('page-change', heard);
    let prevented: boolean | undefined;
    element.addEventListener('click', (event) => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    });
    link(element, '2').click();
    expect(prevented).toBe(false);
    expect(heard).not.toHaveBeenCalled();
  });

  it('passes focus to the first link that leads somewhere', async () => {
    const element = await write();
    element.focus();
    expect(document.activeElement).toBe(link(element, '1'));
  });

  it('has no use for the page on the tag, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await write('page="2" page-count="2"');
    expect(warn.mock.calls.flat().join()).toContain('has "page", "pageCount" set on the tag');
    warn.mockRestore();
  });
});
