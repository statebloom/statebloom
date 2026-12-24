// What a host that only knows the DOM relies on in every element that wraps a template function:
// a configuration set at any time takes effect, nodes survive an update and a move, and the tag's
// own attributes stay the host's to change.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type AnyElement, FIXTURES, loadStyles } from './elements.test.support.js';

const early = new Map<string, AnyElement>();

beforeAll(async () => {
  await loadStyles();
  // Created, configured and connected while their tags are unknown, as in a page whose script
  // defines the elements last.
  for (const { configurations, tag } of FIXTURES) {
    const element = document.createElement(tag) as unknown as AnyElement;
    element.configuration = configurations[0];
    document.body.append(element);
    early.set(tag, element);
  }
  for (const { define } of FIXTURES) {
    define();
    define();
  }
});
afterEach(() => document.body.replaceChildren());

describe.each(FIXTURES)('<$tag>', ({ configurations, markup, root, tag }) => {
  const [first, second] = configurations;
  const part = (element: AnyElement): Element | null =>
    root === undefined ? element : element.querySelector(root);
  const mount = (): AnyElement => {
    const element = document.createElement(tag) as unknown as AnyElement;
    element.configuration = first;
    document.body.append(element);
    return element;
  };

  it('applies a configuration set before the tag was defined, and later ones', () => {
    const element = early.get(tag)!;
    document.body.append(element);
    expect(element.outerHTML).toContain(markup[0]);
    element.configuration = second;
    expect(element.outerHTML).toContain(markup[1]);
  });

  it('updates its nodes in place', () => {
    const element = mount();
    const before = part(element);
    expect(before).not.toBeNull();
    element.configuration = second;
    expect(element.outerHTML).toContain(markup[1]);
    expect(element.outerHTML).not.toContain(markup[0]);
    expect(part(element)).toBe(before);
  });

  it('keeps its nodes when moved, and applies what was set while it was out', () => {
    const element = mount();
    const before = part(element);
    element.remove();
    element.configuration = second;
    document.body.append(element);
    expect(element.outerHTML).toContain(markup[1]);
    expect(part(element)).toBe(before);
  });

  it('shares the class attribute with the host', () => {
    const element = mount();
    const own = element.className;
    element.className = 'mine';
    expect(element.className.split(' ')).toEqual(['mine', ...own.split(' ')]);
    element.configuration = second;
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
