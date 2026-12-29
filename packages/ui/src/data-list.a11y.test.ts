// a11y coverage for the generic Data List primitive. This file asserts the `<dl>`/`<dt>`/`<dd>`
// structure and pairing, the multiple-`<dd>`-per-`<dt>` case, the empty-list edge case, that no
// wrapping `<div>` group element is used (see `data-list.ts`'s file header: a wrapping div would need
// `display: contents` to keep its `dt`/`dd` children in the outer grid, and `display: contents` has a
// documented history of stripping content from the accessibility tree in some browser/AT
// combinations), the `class` override contract, `testId` passthrough, and the SC 1.4.12 "no fixed
// height" check that `breadcrumb.a11y.test.ts` and `item.a11y.test.ts` also carry.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@statebloom/view';
import { dataList, dataListClass, type DataListItem } from './data-list.js';

let container: HTMLDivElement;

function mount(node: unknown): HTMLElement {
  container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container.querySelector('dl')!;
}

afterEach(() => {
  document.body.replaceChildren();
});

const ITEMS: readonly DataListItem[] = [
  { term: 'Status', values: ['Active'] },
  { term: 'Owner', values: ['Ada Lovelace'] },
  { term: 'Region', values: ['West'] },
];

describe('dataList — <dl>/<dt>/<dd> structure and pairing', () => {
  it('renders a real <dl>', () => {
    const el = mount(dataList({ items: ITEMS }));
    expect(el.tagName).toBe('DL');
  });

  it('renders exactly one <dt> and one <dd> per item, direct children of the <dl>', () => {
    const el = mount(dataList({ items: ITEMS }));
    const children = [...el.children];
    expect(children.filter((child) => child.tagName === 'DT')).toHaveLength(ITEMS.length);
    expect(children.filter((child) => child.tagName === 'DD')).toHaveLength(ITEMS.length);
  });

  it('every <dt> immediately precedes its own <dd> in document order (term/value pairing)', () => {
    const el = mount(dataList({ items: ITEMS }));
    const children = [...el.children];
    for (const [index, item] of ITEMS.entries()) {
      const dt = children[index * 2];
      const dd = children[index * 2 + 1];
      expect(dt?.tagName).toBe('DT');
      expect(dt?.textContent?.trim()).toBe(item.term);
      expect(dd?.tagName).toBe('DD');
      expect(dd?.textContent?.trim()).toBe(item.values[0]);
    }
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(
      mount(dataList({ items: ITEMS, testId: 'gallery.data-list' })).getAttribute('data-testid')
    ).toBe('gallery.data-list');
    expect(mount(dataList({ items: ITEMS })).hasAttribute('data-testid')).toBe(false);
  });
});

describe('dataList — container query lives on a wrapper, not the <dl>', () => {
  it('the <dl> holds the grid + @min variant while a parent wrapper is the @container', () => {
    const el = mount(dataList({ items: ITEMS }));
    expect(el.className).not.toContain('sb:@container');
    expect(el.className).toContain('sb:grid-cols-1');
    expect(el.className).toContain('sb:@sb-sm:grid-cols-[max-content_1fr]');
    expect(el.parentElement!.className).toContain('sb:@container');
  });
});

describe('dataList — direct dt/dd siblings, no wrapping <div> group', () => {
  it('never emits a <div> inside the <dl>', () => {
    const el = mount(dataList({ items: ITEMS }));
    expect(el.querySelector('div')).toBeNull();
  });

  it('every direct child of the <dl> is a <dt> or <dd> — nothing else', () => {
    const el = mount(dataList({ items: ITEMS }));
    for (const child of el.children) {
      expect(['DT', 'DD']).toContain(child.tagName);
    }
  });
});

describe('dataList — multiple <dd> per <dt> (a key with several values)', () => {
  it('renders one <dd> per value, all immediately after their shared <dt>', () => {
    const items: readonly DataListItem[] = [
      { term: 'Phone', values: ['+1 555-0100', '+1 555-0101'] },
      { term: 'Email', values: ['ada@example.com'] },
    ];
    const el = mount(dataList({ items }));
    const children = [...el.children];
    expect(children.map((child) => child.tagName)).toEqual(['DT', 'DD', 'DD', 'DT', 'DD']);
    expect(children[1]?.textContent?.trim()).toBe('+1 555-0100');
    expect(children[2]?.textContent?.trim()).toBe('+1 555-0101');
    expect(children[4]?.textContent?.trim()).toBe('ada@example.com');
  });
});

describe('dataList — empty list (edge case)', () => {
  it('renders a valid, empty <dl> with no dt/dd children', () => {
    const el = mount(dataList({ items: [] }));
    expect(el.tagName).toBe('DL');
    expect(el.children).toHaveLength(0);
  });
});

describe('dataListClass — override contract', () => {
  it('emits a base class by default', () => {
    const cls = dataListClass({});
    expect(cls.length).toBeGreaterThan(0);
  });

  it('lets a conflicting consumer utility deterministically win the primitive default', () => {
    const cls = dataListClass({ class: 'gap-x-2' });
    expect(cls).toContain('gap-x-2');
    expect(cls).not.toContain('sb:gap-x-6');
  });

  it('appends a non-conflicting escape-hatch class', () => {
    expect(dataListClass({ class: 'mt-4' })).toContain('mt-4');
  });
});

describe('dataList — no fixed height on text-bearing nodes (SC 1.4.12)', () => {
  it('never emits a fixed h-* utility anywhere in its rendered subtree', () => {
    const el = mount(dataList({ items: ITEMS }));
    const fixedHeightPattern = /\bh-\d+\b/;
    const nodes = [el, ...Array.from(el.querySelectorAll('[class]'))];
    for (const node of nodes) {
      expect(node.className).not.toMatch(fixedHeightPattern);
    }
  });
});

describe('data-list — print', () => {
  it('keeps every term and value whole across printed pages', () => {
    const el = mount(dataList({ items: [{ term: 'Phone', values: ['1', '2'] }] }));
    const cells = el.querySelectorAll('dt, dd');
    expect(cells).toHaveLength(3);
    // a term never ends a page apart from its value
    expect(el.querySelector('dt')?.classList.contains('sb:print:break-after-avoid')).toBe(true);
    for (const cell of cells)
      expect(cell.classList.contains('sb:print:break-inside-avoid')).toBe(true);
  });
});
