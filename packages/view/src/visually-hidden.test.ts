// Coverage for the shared `visuallyHiddenClass` primitive, which returns the `sr-only` utility
// class for visually hidden text. The `focusable` mode serves the skip-to-content link
// (`skip-link.ts`), which is hidden until it receives focus.
import { describe, expect, it } from 'vitest';
import { applyVisuallyHidden, visuallyHiddenClass } from './visually-hidden.js';

describe('visuallyHiddenClass', () => {
  it('defaults to the plain `sr-only` convention (always visually hidden)', () => {
    expect(visuallyHiddenClass()).toBe('sb:sr-only');
  });

  it('with no options is the plain sr-only class literal', () => {
    // With no options the helper returns exactly the plain `sr-only` literal, so a caller using it
    // renders the same class string as one that writes the literal.
    expect(visuallyHiddenClass({})).toBe('sb:sr-only');
  });

  it('adds `focus:not-sr-only` when `focusable: true` (the skip-link mode)', () => {
    expect(visuallyHiddenClass({ focusable: true })).toBe('sb:sr-only sb:focus:not-sr-only');
  });

  it('does not add `focus:not-sr-only` when `focusable: false`', () => {
    expect(visuallyHiddenClass({ focusable: false })).toBe('sb:sr-only');
  });

  it('appends a consumer `class` override last (§2522 override contract)', () => {
    expect(visuallyHiddenClass({ class: 'extra-class' })).toBe('sb:sr-only extra-class');
    expect(visuallyHiddenClass({ focusable: true, class: 'extra-class' })).toBe(
      'sb:sr-only sb:focus:not-sr-only extra-class'
    );
  });
});

describe('applyVisuallyHidden', () => {
  it('writes the clipped one-pixel box onto the element itself, with no stylesheet', () => {
    const el = document.createElement('div');
    applyVisuallyHidden(el);
    expect(el.style.getPropertyValue('position')).toBe('absolute');
    expect(el.style.getPropertyValue('width')).toBe('1px');
    expect(el.style.getPropertyValue('height')).toBe('1px');
    expect(el.style.getPropertyValue('margin')).toBe('-1px');
    expect(el.style.getPropertyValue('overflow')).toBe('hidden');
    expect(el.style.getPropertyValue('clip-path')).toBe('inset(50%)');
    // Hidden from sight, not from the accessibility tree.
    expect(el.style.getPropertyValue('display')).toBe('');
    expect(el.hidden).toBe(false);
  });
});
