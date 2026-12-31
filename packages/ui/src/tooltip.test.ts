// Pure unit coverage for `tooltip.ts`'s class-string function. No DOM here (see
// `tooltip.a11y.test.ts` for the mounted-element integration coverage); this file pins the contract
// the function promises callers.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { describe, expect, it } from 'vitest';
import { tooltipContentClass } from './tooltip.js';

describe('tooltipContentClass', () => {
  it("inverts the page's own text and background tokens, so it reads in every theme", () => {
    const cls = tooltipContentClass();
    expect(cls).toContain('sb:bg-app-fg');
    expect(cls).toContain('sb:text-app-bg');
  });

  it('has a transparent border, which forced colors draws when they replace the background', () => {
    const cls = tooltipContentClass();
    expect(cls).toMatch(/(^|\s)(?:sb:)?border(\s|$)/);
    expect(cls).toContain('sb:border-transparent');
  });

  it('sets no display, which would beat the hidden attribute the element toggles', () => {
    expect(tooltipContentClass()).not.toMatch(
      /(^|\s)(?:sb:)?(block|flex|grid|inline-flex|inline-block)(\s|$)/
    );
  });

  it('keeps pointer events, so the pointer can move onto the bubble (SC 1.4.13)', () => {
    expect(tooltipContentClass()).not.toContain('sb:pointer-events-none');
  });

  it('caps its width and sets no fixed height, so long text wraps', () => {
    const cls = tooltipContentClass();
    expect(cls).toContain('sb:max-w-xs');
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?h-(\d|\[)/);
  });

  it('merges a caller class last (override contract)', () => {
    const cls = tooltipContentClass({ class: 'text-sm' });
    expect(cls).toMatch(/(^|\s)(?:sb:)?text-sm$/);
    expect(cls).not.toContain('sb:text-xs');
  });
});
