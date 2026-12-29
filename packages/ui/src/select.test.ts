// Pure unit coverage for `select.ts`'s class-string functions. No DOM here (see
// `select.a11y.test.ts` for the mounted-primitive integration coverage); this file pins the contract
// these functions promise callers.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { describe, expect, it } from 'vitest';
import { selectClass, selectContentClass, selectItemClass, selectTriggerClass } from './select.js';
import { CONTROL_MIN_BLOCK_CLASS } from './control-size.js';

describe('selectClass', () => {
  it('gives the inline-by-default custom element a block box', () => {
    expect(selectClass()).toContain('block');
  });

  it('merges a caller class last (override contract)', () => {
    const cls = selectClass({ class: 'w-64' });
    expect(cls).toContain('w-64');
    expect(cls).not.toContain('sb:w-full');
  });
});

describe('selectTriggerClass', () => {
  it("uses <sb-input>'s field border token and ring, with a floor instead of a fixed height", () => {
    const cls = selectTriggerClass();
    expect(cls).toContain('sb:border-border-control');
    expect(cls).toContain('sb:focus-visible:ring-focus-ring');
    expect(cls).toContain(CONTROL_MIN_BLOCK_CLASS.md);
    // Multiple mode lists every selected label, so the trigger must be able to grow.
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
  });

  it("marks open with the trigger's own :state(open), and flips the chevron (a shape change)", () => {
    const cls = selectTriggerClass();
    expect(cls).toContain('sb:state-open:ring-focus');
    expect(cls).toContain('sb:state-open:after:rotate-[225deg]');
    expect(cls).not.toContain('data-[state=open]');
    expect(cls).not.toContain('aria-expanded:');
  });

  it("styles disabled off the trigger's :state(disabled), never aria-disabled or opacity", () => {
    const cls = selectTriggerClass();
    expect(cls).toContain('sb:state-disabled:text-text-muted');
    expect(cls).toContain('sb:forced-colors:state-disabled:border-dashed');
    expect(cls).not.toContain('aria-disabled:');
    expect(cls).not.toContain('opacity-');
  });

  it('removes the chevron transition under reduced motion', () => {
    expect(selectTriggerClass()).toContain('sb:motion-reduce:after:transition-none');
  });

  it('merges a caller class last (override contract)', () => {
    const cls = selectTriggerClass({ class: 'px-4' });
    expect(cls).toContain('px-4');
    expect(cls).not.toContain('sb:px-3');
  });
});

describe('selectContentClass', () => {
  it("is a popup surface like the package's others, without a display utility that would beat `hidden`", () => {
    const cls = selectContentClass();
    expect(cls).toContain('sb:shadow-overlay');
    expect(cls).toContain('sb:bg-surface');
    expect(cls).toContain('sb:rounded-control');
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?(block|flex|grid|inline-block)(\s|$)/);
  });

  it('merges a caller class last (override contract)', () => {
    const cls = selectContentClass({ class: 'max-h-80' });
    expect(cls).toContain('max-h-80');
    expect(cls).not.toContain('sb:max-h-60');
  });
});

describe('selectItemClass', () => {
  it("reacts to the item's own custom states and the data-highlighted mirror, no invented attribute", () => {
    const cls = selectItemClass();
    expect(cls).toContain('state-selected:');
    expect(cls).toContain('state-disabled:');
    expect(cls).toContain('sb:data-[highlighted]:bg-accent-soft');
    expect(cls).not.toContain('data-[selected]:');
    expect(cls).not.toContain('data-[disabled]:');
  });

  it('marks selected with a check mark drawn from borders, not colour alone', () => {
    const cls = selectItemClass();
    expect(cls).toContain('sb:state-selected:before:border-r-2');
    expect(cls).toContain('sb:state-selected:before:border-b-2');
    // The unselected row draws no border, so forced colors cannot turn it into a visible mark.
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?before:border-(r|b)-2/);
  });

  it('keeps the highlighted row visible under forced colors with an outline', () => {
    const cls = selectItemClass();
    expect(cls).toContain('sb:forced-colors:data-[highlighted]:outline-2');
    expect(cls).toContain('sb:forced-colors:data-[highlighted]:[outline-color:Highlight]');
  });

  it('disabled text uses a muted token plus line-through under forced colors, never opacity', () => {
    const cls = selectItemClass();
    expect(cls).toContain('sb:state-disabled:text-text-muted');
    expect(cls).toContain('sb:forced-colors:state-disabled:line-through');
    expect(cls).not.toContain('opacity-');
  });

  it('merges a caller class last (override contract)', () => {
    const cls = selectItemClass({ class: 'py-3' });
    expect(cls).toContain('py-3');
    expect(cls).not.toContain('sb:py-2');
  });
});
