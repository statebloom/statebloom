// Pure unit coverage for `popover.ts`'s class-string functions. No DOM here (see
// `popover.a11y.test.ts` for the mounted-element integration coverage); this file pins the contract
// these functions promise callers.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { describe, expect, it } from 'vitest';
import { buttonClass } from './button.js';
import { popoverContentClass, popoverTriggerClass } from './popover.js';

describe('popoverTriggerClass', () => {
  it("is button.ts's small outline button, so it has a background and the focus ring", () => {
    const cls = popoverTriggerClass();
    for (const c of buttonClass({ size: 'sm', variant: 'outline' }).split(/\s+/)) {
      expect(cls.split(/\s+/)).toContain(c);
    }
    // Without a reset a <button> keeps the browser's face unless a background is set.
    expect(cls).toMatch(/(^|\s)(?:sb:)?bg-transparent(\s|$)/);
    expect(cls).toContain('sb:focus-visible:ring-focus');
  });

  it('marks open with the data-state the element writes, plus a Highlight outline under forced colors', () => {
    const cls = popoverTriggerClass();
    expect(cls).toContain('sb:data-[state=open]:bg-surface-muted');
    expect(cls).toContain('sb:forced-colors:data-[state=open]:outline-solid');
    expect(cls).toContain('sb:forced-colors:data-[state=open]:[outline-color:Highlight]');
  });

  it('keeps font-medium beside the inherited font family', () => {
    const cls = popoverTriggerClass();
    expect(cls).toContain('sb:font-[family-name:inherit]');
    expect(cls).toContain('sb:font-medium');
  });

  it('merges a caller class last (override contract)', () => {
    const cls = popoverTriggerClass({ class: 'px-2' });
    expect(cls).toMatch(/(^|\s)(?:sb:)?px-2$/);
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?px-3(\s|$)/);
  });
});

describe('popoverContentClass', () => {
  it("is a popup surface like the package's others, with body padding", () => {
    const cls = popoverContentClass();
    expect(cls).toContain('sb:bg-surface');
    expect(cls).toContain('sb:border-border');
    expect(cls).toContain('sb:rounded-control');
    expect(cls).toContain('sb:shadow-overlay');
    expect(cls).toMatch(/(^|\s)(?:sb:)?p-4(\s|$)/);
  });

  it('sets no display, which would beat the hidden attribute the element toggles', () => {
    expect(popoverContentClass()).not.toMatch(
      /(^|\s)(?:sb:)?(block|flex|grid|inline-flex|inline-block)(\s|$)/
    );
  });

  it('fits a 320 CSS px viewport and sets no fixed height', () => {
    const cls = popoverContentClass();
    expect(cls).toContain('sb:max-w-[calc(100vw-2rem)]');
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?h-(\d|\[)/);
  });

  it('merges a caller class last (override contract)', () => {
    const cls = popoverContentClass({ class: 'w-96' });
    expect(cls).toContain('w-96');
    expect(cls).not.toContain('sb:w-72');
  });
});
