// Coverage for the icon-registry mechanism in `@statebloom/view`: registration, successful lookup,
// sizing/aria wrapper behavior, and the unknown-name contract (fail loud in dev/test, fail soft in
// production). A consuming application's own icon catalog and the markup for its real
// icon names are covered by that application's tests.
import { afterEach, describe, expect, it } from 'vitest';
import { svg, type TemplateResult } from 'lit-html';
import { render } from './render.js';
import { icon, iconClass, registerIcons, type IconSize } from './icon.js';
import { withNodeEnv } from './environment.test.support.js';

function mount(node: unknown): SVGSVGElement {
  const container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container.firstElementChild as SVGSVGElement;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('registerIcons + icon — registration and lookup', () => {
  it('renders a registered fragment inside the shared svg wrapper', () => {
    registerIcons({ TestMechanismSquare: svg`<rect width="10" height="10" />` });
    const el = mount(icon('TestMechanismSquare'));
    expect(el.tagName.toLowerCase()).toBe('svg');
    expect(el.childElementCount).toBeGreaterThan(0);
    expect(el.firstElementChild?.tagName.toLowerCase()).toBe('rect');
  });

  it('merges catalogs across multiple registerIcons() calls (does not clear prior entries)', () => {
    registerIcons({ TestMechanismA: svg`<circle r="1" />` });
    registerIcons({ TestMechanismB: svg`<circle r="2" />` });
    expect(() => mount(icon('TestMechanismA'))).not.toThrow();
    expect(() => mount(icon('TestMechanismB'))).not.toThrow();
  });

  it('a later registerIcons() call overrides a name registered earlier', () => {
    registerIcons({ TestMechanismOverride: svg`<circle r="1" />` });
    registerIcons({ TestMechanismOverride: svg`<rect width="1" height="1" />` });
    const el = mount(icon('TestMechanismOverride'));
    expect(el.firstElementChild?.tagName.toLowerCase()).toBe('rect');
  });
});

// Directional entries. This file
// pins the markup contract only; whether the mirror happens under a right-to-left ancestor (and
// does not inside an LTR island) needs a real browser, and no automated check in this repository
// measures it.
describe('registerIcons + icon — directional entries', () => {
  /** The rendered markup without lit's per-render marker comments, whose ids vary per render. */
  const markup = (el: Element): string => {
    const comments = document.createTreeWalker(el, NodeFilter.SHOW_COMMENT);
    const found: Node[] = [];
    while (comments.nextNode() !== null) found.push(comments.currentNode);
    for (const comment of found) comment.parentNode!.removeChild(comment);
    return el.outerHTML;
  };

  it('a bare-fragment entry renders its fragment byte-identically, unwrapped', () => {
    registerIcons({ TestDirectionalBare: svg`<path d="m9 18 6-6-6-6" />` });
    // Golden markup for a bare-fragment entry, in both the default and the
    // labelled/sized/escape-hatch configurations, so every bound attribute is covered.
    expect(markup(mount(icon('TestDirectionalBare')))).toBe(
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" class="sb:size-4 sb:stroke-icon" ' +
        'aria-hidden="true">\n' +
        '    <path d="m9 18 6-6-6-6"></path>\n  </svg>'
    );
    expect(
      markup(mount(icon('TestDirectionalBare', { ariaLabel: 'L', class: 'x', size: 'lg' })))
    ).toBe(
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" class="sb:size-6 sb:stroke-icon x" role="img" ' +
        'aria-label="L">\n    <path d="m9 18 6-6-6-6"></path>\n  </svg>'
    );
  });

  it('a catalog typed as Record<string, TemplateResult> registers', () => {
    // A catalog typed as `Record<string, TemplateResult>`, held in a variable of exactly that type:
    // if the parameter ever stopped accepting it, this file would fail to type-check.
    const legacyCatalog: Record<string, TemplateResult> = {
      TestDirectionalLegacy: svg`<circle r="1" />`,
    };
    registerIcons(legacyCatalog);
    const el = mount(icon('TestDirectionalLegacy'));
    expect(el.hasAttribute('data-icon-directional')).toBe(false);
    expect(el.firstElementChild?.tagName.toLowerCase()).toBe('circle');
  });

  it('a directional entry carries the svg hook and wraps its fragment in the mirror group', () => {
    registerIcons({
      TestDirectionalArrow: { directional: true, fragment: svg`<path d="m12 19-7-7 7-7" />` },
    });
    const el = mount(icon('TestDirectionalArrow', { size: 'lg' }));
    expect(el.getAttribute('data-icon-directional')).toBe('');
    const group = el.firstElementChild;
    expect(group?.tagName.toLowerCase()).toBe('g');
    expect(group?.namespaceURI).toBe('http://www.w3.org/2000/svg');
    // Keyed on `dir` ancestors with the LTR island excluded (see icon.ts's module header).
    expect(group?.getAttribute('class')).toBe(
      'sb:origin-center sb:[[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:-scale-x-100'
    );
    expect(group?.firstElementChild?.getAttribute('d')).toBe('m12 19-7-7 7-7');
    // The rest of the wrapper matches a bare-fragment entry: same sizing, viewBox, stroke and a11y.
    expect(el.getAttribute('class')).toBe('sb:size-6 sb:stroke-icon');
    expect(el.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(el.getAttribute('aria-hidden')).toBe('true');
  });

  it('an object entry without `directional: true` renders exactly like the bare fragment', () => {
    registerIcons({
      TestDirectionalObjectBare: svg`<path d="M5 12h14" />`,
      TestDirectionalObjectPlain: { fragment: svg`<path d="M5 12h14" />` },
    });
    expect(markup(mount(icon('TestDirectionalObjectPlain')))).toBe(
      markup(mount(icon('TestDirectionalObjectBare')))
    );
  });

  it('re-registering a directional name as a bare fragment drops the hook (last registration wins)', () => {
    registerIcons({ TestDirectionalFlip: { directional: true, fragment: svg`<circle r="1" />` } });
    expect(mount(icon('TestDirectionalFlip')).hasAttribute('data-icon-directional')).toBe(true);
    registerIcons({ TestDirectionalFlip: svg`<circle r="1" />` });
    const el = mount(icon('TestDirectionalFlip'));
    expect(el.hasAttribute('data-icon-directional')).toBe(false);
    expect(el.firstElementChild?.tagName.toLowerCase()).toBe('circle');
  });
});

describe('icon — wrapper mechanism (sizing, viewBox, stroke, a11y)', () => {
  it('emits a fixed 24x24 viewBox with no width/height attributes', () => {
    registerIcons({ TestMechanismWrapper: svg`<path d="M0 0" />` });
    const el = mount(icon('TestMechanismWrapper'));
    expect(el.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(el.hasAttribute('width')).toBe(false);
    expect(el.hasAttribute('height')).toBe(false);
  });

  it('uses currentColor stroke and no fill, so color is inherited from surrounding text', () => {
    registerIcons({ TestMechanismStroke: svg`<path d="M0 0" /></svg>` });
    const el = mount(icon('TestMechanismStroke'));
    expect(el.getAttribute('stroke')).toBe('currentColor');
    expect(el.getAttribute('fill')).toBe('none');
  });

  it('is decorative (aria-hidden, no role/label) by default', () => {
    registerIcons({ TestMechanismDecorative: svg`<path d="M0 0" />` });
    const el = mount(icon('TestMechanismDecorative'));
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.hasAttribute('role')).toBe(false);
    expect(el.hasAttribute('aria-label')).toBe(false);
  });

  it('exposes an accessible name when ariaLabel is given (role=img, not hidden)', () => {
    registerIcons({ TestMechanismLabelled: svg`<path d="M0 0" />` });
    const el = mount(icon('TestMechanismLabelled', { ariaLabel: 'Widget' }));
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toBe('Widget');
    expect(el.hasAttribute('aria-hidden')).toBe(false);
  });

  it('treats an empty ariaLabel as decorative (no bogus empty name)', () => {
    registerIcons({ TestMechanismEmptyLabel: svg`<path d="M0 0" />` });
    const el = mount(icon('TestMechanismEmptyLabel', { ariaLabel: '' }));
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.hasAttribute('role')).toBe(false);
  });
});

describe('iconClass — spacing-derived sizing and the stroke token', () => {
  it('defaults to sm (size-4)', () => {
    expect(iconClass()).toBe('sb:size-4 sb:stroke-icon');
  });

  it('maps each size step to a size-* utility', () => {
    const cases: ReadonlyArray<[IconSize, string]> = [
      ['xs', 'sb:size-3 sb:stroke-icon'],
      ['sm', 'sb:size-4 sb:stroke-icon'],
      ['md', 'sb:size-5 sb:stroke-icon'],
      ['lg', 'sb:size-6 sb:stroke-icon'],
    ];
    for (const [size, expected] of cases) {
      expect(iconClass({ size })).toBe(expected);
    }
  });

  it('appends the escape-hatch class after the size and stroke utilities', () => {
    expect(iconClass({ size: 'lg', class: 'text-accent-strong' })).toBe(
      'sb:size-6 sb:stroke-icon text-accent-strong'
    );
  });
});

describe('icon — unregistered name (fail-loud dev/test, fail-soft prod)', () => {
  it('throws a descriptive error in dev/test naming the icon and that it is unregistered', () => {
    withNodeEnv('test', () => {
      expect(() => icon('TotallyUnregisteredIconName')).toThrow(/TotallyUnregisteredIconName/);
      expect(() => icon('TotallyUnregisteredIconName')).toThrow(/not (a )?registered/i);
    });
  });

  it('does not throw for an undefined NODE_ENV (defaults to the dev/test fail-loud posture)', () => {
    withNodeEnv(undefined, () => {
      expect(() => icon('AnotherUnregisteredName')).toThrow(/AnotherUnregisteredName/);
    });
  });
});
