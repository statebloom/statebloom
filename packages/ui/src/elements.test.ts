// What a host that only knows the DOM relies on in every element that wraps a template function:
// an option written at any time takes effect, nodes survive an update and a move, and the tag's
// own attributes stay the host's to change.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type AnyElement, FIXTURES, loadStyles, update } from './elements.test.support.js';

const early = new Map<string, AnyElement>();

beforeAll(async () => {
  await loadStyles();
  // Created, set up and connected while their tags are unknown, as in a page whose script
  // defines the elements last.
  for (const { options, tag } of FIXTURES) {
    const element = document.createElement(tag) as unknown as AnyElement;
    Object.assign(element, options[0]);
    document.body.append(element);
    early.set(tag, element);
  }
  for (const { define } of FIXTURES) {
    define();
    define();
  }
});
afterEach(() => document.body.replaceChildren());

describe.each(FIXTURES)('<$tag>', ({ options, markup, root, tag }) => {
  const [first, second] = options;
  const part = (element: AnyElement): Element | null =>
    root === undefined ? element : element.querySelector(root);
  const mount = (): AnyElement => {
    const element = document.createElement(tag) as unknown as AnyElement;
    Object.assign(element, first);
    document.body.append(element);
    return element;
  };

  it('applies options set before the tag was defined, and later ones', async () => {
    const element = early.get(tag)!;
    document.body.append(element);
    expect(element.outerHTML).toContain(markup[0]);
    await update(element, second);
    expect(element.outerHTML).toContain(markup[1]);
  });

  it('updates its nodes in place', async () => {
    const element = mount();
    const before = part(element);
    expect(before).not.toBeNull();
    await update(element, second);
    expect(element.outerHTML).toContain(markup[1]);
    expect(element.outerHTML).not.toContain(markup[0]);
    expect(part(element)).toBe(before);
  });

  it('keeps its nodes when moved, and applies what was set while it was out', () => {
    const element = mount();
    const before = part(element);
    element.remove();
    Object.assign(element, second);
    document.body.append(element);
    expect(element.outerHTML).toContain(markup[1]);
    expect(part(element)).toBe(before);
  });

  it('shares the class attribute with the host', async () => {
    const element = mount();
    const own = element.className;
    element.className = 'mine';
    expect(element.className.split(' ')).toEqual(['mine', ...own.split(' ')]);
    await update(element, second);
    expect(element.classList.contains('mine')).toBe(true);
  });

  it('is not laid out while hidden', () => {
    const element = mount();
    element.append('text');
    const box = document.createRange();
    box.selectNodeContents(element);
    expect(box.getClientRects().length).toBeGreaterThan(0);
    element.hidden = true;
    expect(box.getClientRects()).toHaveLength(0);
    element.hidden = false;
    expect(box.getClientRects().length).toBeGreaterThan(0);
  });
});
