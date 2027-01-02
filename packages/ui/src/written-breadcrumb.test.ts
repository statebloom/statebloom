// `sb-breadcrumb` around a list the author wrote (ADR-0041 §4, #1195): the list stays where it is, and
// the tag is the box.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineBreadcrumb } from './breadcrumb.js';

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const loaded = Promise.withResolvers<Event>();
  sheet.onload = loaded.resolve;
  sheet.onerror = loaded.reject;
  document.head.append(sheet);
  await loaded.promise;
  defineBreadcrumb('zw-breadcrumb');
});
afterEach(() => document.body.replaceChildren());

const LIST =
  '<ol><li><a href="#home">Home</a></li><li><a href="#acme">Acme</a></li><li aria-current="page">Tower</li></ol>';

/** Write `markup` and wait for the renders it causes. */
async function write(markup: string): Promise<HTMLElement> {
  document.body.innerHTML = markup;
  await new Promise((done) => setTimeout(done));
  return document.querySelector<HTMLElement>('zw-breadcrumb')!;
}

describe('a written breadcrumb', () => {
  it('keeps the list, adds nothing beside it and is the navigation', async () => {
    const element = await write(`<zw-breadcrumb>${LIST}</zw-breadcrumb>`);
    expect(element.children).toHaveLength(1);
    expect(element.querySelector('ol')!.outerHTML).toBe(LIST);
    expect(element.getAttribute('role')).toBe('navigation');
    expect(element.getAttribute('aria-label')).toBe('Breadcrumb');
    element.setAttribute('label', 'You are here');
    await new Promise((done) => setTimeout(done));
    expect(element.getAttribute('aria-label')).toBe('You are here');
  });

  it('leaves the landmark to a <nav> the author wrote inside', async () => {
    const element = await write(
      `<zw-breadcrumb><nav aria-label="Trail">${LIST}</nav></zw-breadcrumb>`
    );
    expect(element.hasAttribute('role')).toBe(false);
    expect(element.hasAttribute('aria-label')).toBe(false);
  });

  it('draws a separator after each crumb but the last, without text', async () => {
    const element = await write(`<zw-breadcrumb>${LIST}</zw-breadcrumb>`);
    const separators = [...element.querySelectorAll('li')].map(
      (item) => getComputedStyle(item, '::after').content
    );
    expect(separators).toEqual(['""', '""', 'none']);
  });

  it('has no use for `items`', async () => {
    const element = await write(`<zw-breadcrumb>${LIST}</zw-breadcrumb>`);
    Object.assign(element, { items: [{ href: '/', label: 'Other' }] });
    await new Promise((done) => setTimeout(done));
    expect(element.textContent).not.toContain('Other');
    expect(element.querySelectorAll('ol')).toHaveLength(1);
  });

  it('follows its own link and reports no item-activate', async () => {
    const element = await write(`<zw-breadcrumb>${LIST}</zw-breadcrumb>`);
    const report = vi.fn();
    element.addEventListener('item-activate', report);
    await userEvent.click(element.querySelector('a')!);
    expect(location.hash).toBe('#home');
    expect(report).not.toHaveBeenCalled();
    history.replaceState(null, '', location.pathname + location.search);
  });
});
