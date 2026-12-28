// Pure unit coverage for `accordion.ts`'s class-string functions. No DOM here (see
// `accordion.a11y.test.ts` for the mounted-primitive integration coverage).
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { describe, expect, it } from 'vitest';
import {
  accordionClass,
  accordionHeadingClass,
  accordionItemClass,
  accordionPanelClass,
  accordionTriggerClass,
} from './accordion.js';

describe('accordionTriggerClass', () => {
  it('styles open and disabled through the custom states, never a forgeable attribute', () => {
    const cls = accordionTriggerClass();
    expect(cls).toContain('state-open:');
    expect(cls).toContain('state-disabled:');
    expect(cls).not.toContain('data-[open]');
    expect(cls).not.toContain('aria-expanded');
    expect(cls).not.toContain('aria-disabled');
  });

  it('marks open with a shape change (the chevron rotates), which forced colors cannot remove', () => {
    const cls = accordionTriggerClass();
    expect(cls).toContain('after:rotate-45');
    expect(cls).toContain('state-open:after:rotate-[225deg]');
    // The chevron is drawn from borders in the text colour, not a background.
    expect(cls).toContain('after:border-current');
    expect(cls).not.toMatch(/after:bg-/);
  });

  it('turns the chevron transition off under reduced motion and never transitions a layout property', () => {
    const cls = accordionTriggerClass();
    expect(cls).toContain('motion-reduce:after:transition-none');
    expect(cls).not.toMatch(/transition-\[[^\]]*(height|width|padding|margin|top|left)/);
  });

  it('disabled is muted text plus a forced-colors line-through, never opacity', () => {
    const cls = accordionTriggerClass();
    expect(cls).toContain('state-disabled:text-text-muted');
    expect(cls).toContain('forced-colors:state-disabled:line-through');
    expect(cls).not.toContain('opacity-');
  });

  it('carries a focus-visible ring and the target floor', () => {
    const cls = accordionTriggerClass();
    expect(cls).toContain('focus-visible:ring-focus');
    expect(cls).toContain('min-h-[var(--sb-target-min,24px)]');
  });

  it('merges a caller class last (override contract)', () => {
    const cls = accordionTriggerClass({ class: 'px-6' });
    expect(cls).toContain('px-6');
    expect(cls).not.toContain('px-4');
  });
});

describe('accordion container and panel classes', () => {
  it('the Root, item and panel are blocks: a custom element defaults to inline', () => {
    expect(accordionClass()).toMatch(/(^|\s)block(\s|$)/);
    expect(accordionItemClass()).toMatch(/(^|\s)block(\s|$)/);
    expect(accordionPanelClass()).toMatch(/(^|\s)block(\s|$)/);
  });

  it('no part sets a fixed height', () => {
    for (const cls of [
      accordionClass(),
      accordionItemClass(),
      accordionHeadingClass(),
      accordionTriggerClass(),
      accordionPanelClass(),
    ]) {
      expect(cls).not.toMatch(/(^|\s)h-(\d|\[)/);
    }
  });

  it('the heading class removes the user agent margin', () => {
    expect(accordionHeadingClass()).toContain('m-0');
  });

  it('every part merges a caller class last', () => {
    expect(accordionClass({ class: 'border-border-strong' })).not.toMatch(
      /(^|\s)border-border(\s|$)/
    );
    expect(accordionItemClass({ class: 'extra' })).toMatch(/extra$/);
    expect(accordionHeadingClass({ class: 'text-base' })).not.toContain('text-sm');
    expect(accordionPanelClass({ class: 'pb-6' })).not.toContain('pb-4');
  });
});
