// Pure unit coverage for `radio-card.ts`'s class-string functions. No DOM here (see
// `radio-card.a11y.test.ts` for the mounted-primitive integration coverage); this file pins the
// exact literal contract these functions promise callers.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { describe, expect, it } from 'vitest';
import { radioCardClass, radioGroupCardClass } from './radio-card.js';

describe('radioGroupCardClass', () => {
  it('is an intrinsic auto-fit grid (at most two columns), not a self-referencing container query', () => {
    const cls = radioGroupCardClass();
    expect(cls).toContain('grid');
    expect(cls).toContain(
      'sb:grid-cols-[repeat(auto-fit,minmax(max(12rem,calc((100%-0.75rem)/2)),1fr))]'
    );
    expect(cls).not.toContain('sb:@container');
    expect(cls).not.toContain('@sb-sm');
  });

  it('carries no fixed height utility', () => {
    expect(radioGroupCardClass()).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
  });

  it('merges a caller class last (override contract)', () => {
    const cls = radioGroupCardClass({ class: 'gap-6' });
    // tailwind-merge resolves the gap-3/gap-6 conflict, keeping only the caller's.
    expect(cls).toContain('gap-6');
    expect(cls).not.toContain('sb:gap-3');
  });
});

describe('radioCardClass', () => {
  it('is a full-width, min-w-0 card that grows with content, never a fixed height', () => {
    const cls = radioCardClass();
    expect(cls).toContain('sb:w-full');
    expect(cls).toContain('sb:min-w-0');
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?h-\[/);
  });

  it("reacts to the PRIMITIVE'S OWN :state(checked)/:state(disabled) custom states — no invented attribute", () => {
    const cls = radioCardClass();
    expect(cls).toContain('state-checked:');
    expect(cls).toContain('state-disabled:');
    // Forgeable `data-*` attribute variants must not appear: a `data-[checked]:` branch would let a
    // forged attribute trigger the selected styling.
    expect(cls).not.toContain('data-[checked]:');
    expect(cls).not.toContain('data-[disabled]:');
  });

  it('the selected-state forced-colors channel is a width+SystemColor pair, not a color-only signal', () => {
    const cls = radioCardClass();
    expect(cls).toContain('sb:forced-colors:state-checked:border-2');
    expect(cls).toContain('sb:forced-colors:state-checked:[border-color:Highlight]');
  });

  it('disabled text uses a muted TOKEN, never opacity', () => {
    const cls = radioCardClass();
    expect(cls).toContain('sb:state-disabled:text-text-muted');
    expect(cls).not.toContain('opacity-');
  });

  it('does not repeat the dead `border-accent` utility (no --color-accent token exists — see file header)', () => {
    expect(radioCardClass()).not.toContain('border-accent');
  });

  it('merges a caller class last (override contract)', () => {
    const cls = radioCardClass({ class: 'p-6' });
    expect(cls).toContain('p-6');
    expect(cls).not.toContain('sb:p-3');
  });
});
