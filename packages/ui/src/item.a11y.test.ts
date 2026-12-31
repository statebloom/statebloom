// a11y coverage for the generic Item primitive. Item is a non-interactive layout row: the a11y
// contract is that it stays out of the accessibility tree (no bogus role/tabindex) while its
// title/description content, supplied by the caller including heading level, remains plainly
// present for both sighted and AT users.
import { afterEach, describe, expect, it } from 'vitest';
import { html, render } from '@statebloom/view';
import { item, itemClass } from './item.js';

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

describe('item — semantics', () => {
  it('renders a plain container div with no role/tabindex (stays out of the a11y tree)', () => {
    const el = mount(item({ heading: html`<h3>Engineering</h3>` }));
    expect(el.tagName).toBe('DIV');
    expect(el.hasAttribute('role')).toBe(false);
    expect(el.hasAttribute('tabindex')).toBe(false);
  });

  it('exposes the caller-supplied title (including its heading level) to the a11y tree', () => {
    const el = mount(item({ heading: html`<h3>Engineering</h3>` }));
    const heading = el.querySelector('h3');
    expect(heading).not.toBeNull();
    expect(heading?.textContent).toBe('Engineering');
  });

  it('exposes an optional description alongside the title', () => {
    const el = mount(
      item({
        heading: html`<h3>Engineering</h3>`,
        description: html`<p>Builds the platform.</p>`,
      })
    );
    expect(el.querySelector('p')?.textContent).toBe('Builds the platform.');
  });

  it('omits description/media/actions wrappers when absent', () => {
    const el = mount(item({ heading: html`<h3>Engineering</h3>` }));
    expect(el.querySelector('p')).toBeNull();
    expect(el.querySelector('svg')).toBeNull();
    // The root's sole child is the row div (the `@container` query's descendant; see the row-shape
    // describe block below), so the "no actions wrapper" check is one level down: the row itself
    // has exactly one child, the leading block.
    expect(el.firstElementChild?.childElementCount).toBe(1);
  });

  it('renders an optional media slot, wrapped in the shared icon box', () => {
    const el = mount(
      item({
        heading: html`<h3>Engineering</h3>`,
        media: html`<svg data-testid="stub-icon"></svg>`,
      })
    );
    expect(el.querySelector('[data-testid="stub-icon"]')).not.toBeNull();
  });

  it('renders an optional trailing actions slot', () => {
    const el = mount(
      item({
        heading: html`<h3>Engineering</h3>`,
        actions: html`<button data-testid="edit">Edit</button>`,
      })
    );
    expect(el.querySelector('[data-testid="edit"]')).not.toBeNull();
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(
      mount(item({ heading: html`<h3>x</h3>`, testId: 'discipline.row' })).getAttribute(
        'data-testid'
      )
    ).toBe('discipline.row');
    expect(mount(item({ heading: html`<h3>x</h3>` })).hasAttribute('data-testid')).toBe(false);
  });
});

describe('itemClass — override contract', () => {
  it('emits the container-establishing class by default', () => {
    // `itemClass()` describes item's own root box only, the query container (`@container`,
    // `container-type: inline-size`), not the row's flex shape. A CSS query container cannot be
    // affected by a query against itself (in Chromium, a `flex-direction` container-query variant
    // on the same element that declares `@container` never applies), so the row shape lives on a
    // descendant (see the "row shape" describe block below) and is not part of this string.
    const cls = itemClass({});
    expect(cls).toContain('sb:@container');
  });

  it('appends escape-hatch class last', () => {
    expect(itemClass({ class: 'p-4' }).endsWith('p-4')).toBe(true);
  });

  it('lets a conflicting consumer utility deterministically win on the root box', () => {
    const el = mount(item({ heading: html`<h3>x</h3>`, class: 'opacity-50' }));
    expect(el.className).toContain('opacity-50');
    expect(el.className).toContain('sb:@container');
  });

  it("does not extend the override surface to the row's own layout shape", () => {
    // The row's `justify-between`/flex-direction container-query variants are owned by the
    // primitive, as pagination.ts's `@sb-sm:` `<li>` classes are: both sit on descendants of
    // the caller-facing root, so tailwind-merge on the top-level `class` passthrough never sees them.
    const el = mount(item({ heading: html`<h3>x</h3>`, class: 'justify-start' }));
    // The root box has no `justify-between` (it lives on the row), so `justify-start` is simply
    // appended there rather than winning a tailwind-merge conflict.
    expect(el.className).not.toContain('sb:justify-between');
    expect(el.className).toContain('justify-start');
    // The row's own `justify-between` is untouched by the caller's `class`.
    expect(el.firstElementChild?.className).toContain('sb:justify-between');
  });
});

describe('item — row shape responds to its own container, not the viewport', () => {
  it('establishes container-type on its own root via the `@container` utility', () => {
    const el = mount(item({ heading: html`<h3>x</h3>` }));
    expect(el.className).toContain('sb:@container');
  });

  it("the row div (root's sole child) carries the flex-direction container-query variants, not `md:`", () => {
    const el = mount(item({ heading: html`<h3>x</h3>` }));
    const row = el.firstElementChild;
    expect(row).not.toBeNull();
    expect(row?.className).toContain('sb:flex-col');
    expect(row?.className).toContain('sb:@sb-lg:flex-row');
    expect(row?.className).toContain('sb:@sb-lg:items-center');
    expect(row?.className).not.toMatch(/(?:^|\s)(?:sb:)?md:/);
  });

  it('the actions block responds to the same container via `@sb-lg:justify-end`, not `md:`', () => {
    const el = mount(
      item({ heading: html`<h3>x</h3>`, actions: html`<button data-testid="edit">Edit</button>` })
    );
    const actionsWrapper = el.querySelector('[data-testid="edit"]')?.parentElement;
    expect(actionsWrapper?.className).toContain('sb:@sb-lg:justify-end');
    expect(actionsWrapper?.className).not.toMatch(/(?:^|\s)(?:sb:)?md:/);
  });
});

describe('item — no fixed height on text-bearing nodes (SC 1.4.12)', () => {
  it('never emits a fixed h-* utility anywhere in its rendered subtree', () => {
    const el = mount(
      item({
        heading: html`<h3>Engineering</h3>`,
        description: html`<p>Builds the platform.</p>`,
        media: html`<svg></svg>`,
        actions: html`<button>Edit</button>`,
      })
    );
    const fixedHeightPattern = /\bh-\d+\b/;
    const nodes = [el, ...Array.from(el.querySelectorAll('[class]'))];
    for (const node of nodes) {
      expect(node.className).not.toMatch(fixedHeightPattern);
    }
  });
});

// `title`/`description` take `string | TemplateResult`, like `emptyState`.
describe('item — string title and description', () => {
  it('renders string content in its default non-heading elements', () => {
    const el = mount(item({ description: 'Builds the product', heading: 'Engineering' }));
    const paragraphs = [...el.querySelectorAll('p')].map((p) => p.textContent);
    expect(paragraphs).toEqual(['Engineering', 'Builds the product']);
    expect(el.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
  });
});
