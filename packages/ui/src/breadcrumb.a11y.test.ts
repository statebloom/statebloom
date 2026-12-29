// a11y coverage for the generic Breadcrumb primitive. It asserts the same class of contract as
// `pagination.a11y.test.ts` (the other `<nav>`-based primitive with `aria-current="page"` on the
// active item): the `<nav>` landmark and accessible name, the ordered `<ol>`/`<li>` structure,
// `aria-current="page"` on exactly the last crumb, that the current crumb is plain text (not a link;
// see packages/ui/DESIGN.md, "breadcrumb.ts", for why), that separators never reach the accessibility tree, and
// the `class` override contract.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@statebloom/view';
import { breadcrumb, breadcrumbClass, type BreadcrumbItem } from './breadcrumb.js';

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

const TRAIL: readonly BreadcrumbItem[] = [
  { href: '/', label: 'Home' },
  { href: '/acme', label: 'Acme Corp' },
  { href: '/acme/riverside', label: 'Riverside Tower' },
  { href: '/acme/riverside/level-3', label: 'Level 3 fit-out' },
];

describe('breadcrumb — landmark semantics', () => {
  it('renders inside a <nav> landmark with a default accessible name', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    expect(el.tagName).toBe('NAV');
    expect(el.getAttribute('aria-label')).toBe('Breadcrumb');
  });

  it('accepts a caller-supplied nav label', () => {
    const el = mount(breadcrumb({ items: TRAIL, label: 'You are here' }));
    expect(el.getAttribute('aria-label')).toBe('You are here');
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(
      mount(breadcrumb({ items: TRAIL, testId: 'gallery.breadcrumb' })).getAttribute('data-testid')
    ).toBe('gallery.breadcrumb');
    expect(mount(breadcrumb({ items: TRAIL })).hasAttribute('data-testid')).toBe(false);
  });
});

describe('breadcrumb — ordered list structure', () => {
  it('wraps the crumbs in an <ol> (order is semantically meaningful), one <li> per crumb', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    const list = el.querySelector('ol');
    expect(list).not.toBeNull();
    expect(list?.querySelectorAll(':scope > li').length).toBe(TRAIL.length);
    // Not a <ul> — order matters for a breadcrumb, unlike pagination's <ul> page strip.
    expect(el.querySelector('ul')).toBeNull();
  });
});

describe('breadcrumb — exactly one aria-current="page", on the last crumb', () => {
  it('marks only the last crumb aria-current="page"', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    const current = el.querySelectorAll('[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent?.trim()).toBe('Level 3 fit-out');
  });

  it('no earlier crumb carries aria-current', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    const links = [...el.querySelectorAll('a')];
    expect(links.length).toBe(TRAIL.length - 1);
    for (const link of links) {
      expect(link.hasAttribute('aria-current')).toBe(false);
    }
  });
});

describe('breadcrumb — current crumb is plain text, never a link', () => {
  it('the aria-current="page" node is not an <a>', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    const current = el.querySelector('[aria-current="page"]');
    expect(current?.tagName).not.toBe('A');
  });

  it('every non-current crumb IS a real, focusable <a href>', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    const links = [...el.querySelectorAll('a')];
    expect(links).toHaveLength(TRAIL.length - 1);
    for (const [index, link] of links.entries()) {
      expect(link.getAttribute('href')).toBe(TRAIL[index]?.href);
      expect(link.textContent?.trim()).toBe(TRAIL[index]?.label);
    }
  });

  it('reports a click on a non-current crumb, with the entry and its position', () => {
    const onClick = vi.fn();
    const items: BreadcrumbItem[] = [
      { href: '/', label: 'Home' },
      { href: '/x', label: 'X' },
    ];
    const el = mount(breadcrumb({ items, onItemActivate: onClick }));
    // A real engine would follow the href and navigate the test frame away.
    el.addEventListener('click', (event) => event.preventDefault());
    el.querySelector('a')?.click();
    expect(onClick).toHaveBeenCalledExactlyOnceWith(
      { index: 0, item: items[0] },
      expect.any(MouseEvent)
    );
  });
});

describe('breadcrumb — a crumb whose href could run script is plain text', () => {
  it('renders the label with no link, no tab stop, no handler and no aria-current', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onClick = vi.fn();
    const el = mount(
      breadcrumb({
        items: [
          { href: '/', label: 'Home' },
          { href: ' java\nscript:void(0)', label: 'Projects' },
          { href: '/projects/7', label: 'Report' },
        ],
        onItemActivate: onClick,
      })
    );
    const refused = el.querySelectorAll('li')[1]!.firstElementChild as HTMLElement;
    refused.click();
    const reports = warn.mock.calls.map(([message]) => String(message));
    warn.mockRestore();

    expect(refused.tagName).toBe('SPAN');
    expect(refused.textContent).toBe('Projects');
    expect(refused.getAttributeNames()).toEqual(['class']);
    expect(refused.tabIndex).toBe(-1);
    expect(onClick).not.toHaveBeenCalled();
    // The rest of the trail is unchanged.
    expect([...el.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Home']);
    expect(el.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(el.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('[SB208]');
    expect(reports[0]).not.toContain('void(0)');
  });
});

describe('breadcrumb — separators never reach the accessibility tree', () => {
  it('every separator is aria-hidden and there is exactly items.length - 1 of them', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    const separators = [...el.querySelectorAll('[aria-hidden="true"]')];
    expect(separators).toHaveLength(TRAIL.length - 1);
  });

  it('no separator is itself a link or button (purely decorative)', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    for (const separator of el.querySelectorAll('[aria-hidden="true"]')) {
      expect(separator.tagName).not.toBe('A');
      expect(separator.tagName).not.toBe('BUTTON');
    }
  });

  it('the accessible text of the trail does not include the separator glyph outside aria-hidden nodes', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    for (const link of el.querySelectorAll('a')) {
      // A link's own accessible text is exactly its label, never label+separator concatenated.
      expect(link.textContent?.trim()).not.toMatch(/[/›>]/);
    }
    const current = el.querySelector('[aria-current="page"]');
    expect(current?.textContent?.trim()).not.toMatch(/[/›>]/);
  });
});

describe('breadcrumb — single-item trail (edge case)', () => {
  it('renders one <li>, no separator, and the sole crumb is the current (non-link) page', () => {
    const el = mount(breadcrumb({ items: [{ href: '/', label: 'Home' }] }));
    const list = el.querySelector('ol');
    expect(list?.querySelectorAll(':scope > li').length).toBe(1);
    expect(el.querySelectorAll('[aria-hidden="true"]')).toHaveLength(0);
    expect(el.querySelector('a')).toBeNull();
    const current = el.querySelector('[aria-current="page"]');
    expect(current?.textContent?.trim()).toBe('Home');
  });
});

describe('breadcrumbClass — override contract', () => {
  it('emits a base class by default', () => {
    const cls = breadcrumbClass({});
    expect(cls.length).toBeGreaterThan(0);
  });

  it('lets a conflicting consumer utility deterministically win the primitive default', () => {
    const cls = breadcrumbClass({ class: 'w-auto' });
    expect(cls).toContain('w-auto');
    expect(cls).not.toContain('sb:w-full');
  });

  it('appends a non-conflicting escape-hatch class', () => {
    expect(breadcrumbClass({ class: 'mt-4' })).toContain('mt-4');
  });
});

describe('breadcrumb — no fixed height on text-bearing nodes (SC 1.4.12)', () => {
  it('never emits a fixed h-* utility anywhere in its rendered subtree', () => {
    const el = mount(breadcrumb({ items: TRAIL }));
    const fixedHeightPattern = /\bh-\d+\b/;
    const nodes = [el, ...Array.from(el.querySelectorAll('[class]'))];
    for (const node of nodes) {
      expect(node.className).not.toMatch(fixedHeightPattern);
    }
  });
});
