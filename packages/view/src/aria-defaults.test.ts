// Unit coverage for the dual-channel default-ARIA writer. The three behaviours under test are the
// three the mechanism exists to provide:
//   1. the default reaches `ElementInternals` (the spec-correct fallback layer for real AT),
//   2. the default is also written as a DOM attribute (what axe-core / Playwright / testing-library
//      can see; none of them can read `ElementInternals`, see the module header),
//   3. an author-supplied attribute value is never overwritten by a later re-sync.
import { beforeAll, describe, expect, it } from 'vitest';
import { AriaDefaults } from './aria-defaults.js';

class AriaDefaultsHostElement extends HTMLElement {
  readonly defaults: AriaDefaults = new AriaDefaults(this);
}

beforeAll(() => {
  if (!customElements.get('sb-aria-defaults-host')) {
    customElements.define('sb-aria-defaults-host', AriaDefaultsHostElement);
  }
});

// `null` is how a primitive withdraws a state its current role does not support.
describe('AriaDefaults withdrawing a default', () => {
  it('removes the attribute it wrote and leaves an author value', () => {
    const el = mount();
    el.defaults.set('aria-orientation', 'horizontal');
    el.defaults.set('aria-orientation', null);
    expect(el.hasAttribute('aria-orientation')).toBe(false);

    el.setAttribute('aria-orientation', 'vertical');
    el.defaults.set('aria-orientation', null);
    expect(el.getAttribute('aria-orientation')).toBe('vertical');
  });
});

function mount(): AriaDefaultsHostElement {
  const el = document.createElement('sb-aria-defaults-host') as AriaDefaultsHostElement;
  document.body.append(el);
  return el;
}

describe('AriaDefaults', () => {
  it('writes the default to BOTH ElementInternals and the DOM attribute', () => {
    const el = mount();
    el.defaults.set('role', 'combobox');
    expect(el.defaults.internals?.role).toBe('combobox');
    expect(el.getAttribute('role')).toBe('combobox');
  });

  it('maps every covered attribute onto its ElementInternals reflection property', () => {
    const el = mount();
    el.defaults.set('aria-expanded', 'true');
    el.defaults.set('aria-selected', 'true');
    el.defaults.set('aria-disabled', 'false');
    el.defaults.set('aria-checked', 'mixed');
    const internals = el.defaults.internals;
    expect(internals?.ariaExpanded).toBe('true');
    expect(internals?.ariaSelected).toBe('true');
    expect(internals?.ariaDisabled).toBe('false');
    expect(internals?.ariaChecked).toBe('mixed');
    expect(el.getAttribute('aria-expanded')).toBe('true');
    expect(el.getAttribute('aria-selected')).toBe('true');
    expect(el.getAttribute('aria-disabled')).toBe('false');
    expect(el.getAttribute('aria-checked')).toBe('mixed');
  });

  it('keeps updating the attribute across re-syncs while the element still owns it', () => {
    const el = mount();
    el.defaults.set('aria-expanded', 'false');
    el.defaults.set('aria-expanded', 'true');
    el.defaults.set('aria-expanded', 'false');
    expect(el.getAttribute('aria-expanded')).toBe('false');
    expect(el.defaults.internals?.ariaExpanded).toBe('false');
  });

  // WebKit reports a repeated write as a change, and VoiceOver says the state over the name (#466).
  it('writes to ElementInternals only when the default changes', () => {
    const el = mount();
    const writes: (string | null)[] = [];
    const native = Object.getOwnPropertyDescriptor(ElementInternals.prototype, 'ariaExpanded')!;
    Object.defineProperty(el.defaults.internals!, 'ariaExpanded', {
      get: () => native.get!.call(el.defaults.internals),
      set: (value: string | null) => {
        writes.push(value);
        native.set!.call(el.defaults.internals, value);
      },
    });
    for (const value of ['false', 'false', 'true', 'true', null, null]) {
      el.defaults.set('aria-expanded', value);
    }
    expect(writes).toEqual(['false', 'true', null]);
  });

  it('never overwrites an attribute the author authored BEFORE the first sync', () => {
    const el = mount();
    el.setAttribute('role', 'menu');
    el.defaults.set('role', 'combobox');
    expect(el.getAttribute('role')).toBe('menu');
    // The default still reaches the fallback layer — a real accessibility tree lets the author's
    // attribute win over it, which is precisely the layering this mechanism exists to establish.
    expect(el.defaults.internals?.role).toBe('combobox');
  });

  it('never re-clobbers an attribute the author overwrites AFTER the element wrote its default', () => {
    const el = mount();
    el.defaults.set('aria-expanded', 'false');
    expect(el.getAttribute('aria-expanded')).toBe('false');
    el.setAttribute('aria-expanded', 'true'); // author takes over
    el.defaults.set('aria-expanded', 'false'); // a later re-sync must not overwrite it
    el.defaults.set('aria-expanded', 'true');
    el.defaults.set('aria-expanded', 'false');
    expect(el.getAttribute('aria-expanded')).toBe('true');
  });

  it('re-asserts its default when the author REMOVES the attribute entirely', () => {
    const el = mount();
    el.defaults.set('role', 'combobox');
    el.removeAttribute('role');
    el.defaults.set('role', 'combobox');
    expect(el.getAttribute('role')).toBe('combobox');
  });

  it('tracks ownership per attribute, not per element', () => {
    const el = mount();
    el.setAttribute('role', 'menu');
    el.defaults.set('role', 'combobox');
    el.defaults.set('aria-expanded', 'false');
    expect(el.getAttribute('role')).toBe('menu');
    expect(el.getAttribute('aria-expanded')).toBe('false');
  });

  it('attaches ElementInternals at most once, lazily', () => {
    const el = mount();
    const first = el.defaults.internals;
    expect(first).not.toBeNull();
    expect(el.defaults.internals).toBe(first);
  });

  it('still writes the DOM attribute when attachInternals() is unavailable', () => {
    // happy-dom (a devDependency of this package, and the environment several sibling suites run
    // under) implements no `attachInternals()`. The attribute channel must work without it, because
    // it is the channel consumers and audit tools read.
    const host = document.createElement('div');
    document.body.append(host);
    Object.defineProperty(host, 'attachInternals', { configurable: true, value: undefined });
    const defaults = new AriaDefaults(host);
    expect(() => defaults.set('role', 'group')).not.toThrow();
    expect(host.getAttribute('role')).toBe('group');
    expect(defaults.internals).toBeNull();
  });
});
