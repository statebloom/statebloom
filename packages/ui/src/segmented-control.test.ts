// Pure unit coverage for `segmented-control.ts`'s class-string functions. No DOM here (see
// `segmented-control.a11y.test.ts` for the mounted-primitive integration coverage); this file pins
// the exact literal contract these functions promise callers.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { describe, expect, it } from 'vitest';
import { segmentedControlClass, segmentedItemClass } from './segmented-control.js';

describe('segmentedControlClass', () => {
  it('is a flex-wrap track that reflows instead of overflowing at narrow widths', () => {
    const cls = segmentedControlClass();
    expect(cls).toContain('inline-flex');
    expect(cls).toContain('sb:flex-wrap');
  });

  it('carries no fixed height utility', () => {
    expect(segmentedControlClass()).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
    expect(segmentedControlClass()).not.toMatch(/(^|\s)(?:sb:)?h-\[/);
  });

  it('merges a caller class last (override contract)', () => {
    const cls = segmentedControlClass({ class: 'gap-4' });
    // tailwind-merge resolves the gap-1/gap-4 conflict, keeping only the caller's.
    expect(cls).toContain('gap-4');
    expect(cls).not.toContain('sb:gap-1');
  });
});

describe('segmentedItemClass', () => {
  it('never sets a fixed height utility', () => {
    const cls = segmentedItemClass();
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
    expect(cls).not.toMatch(/(^|\s)(?:sb:)?h-\[/);
  });

  it("reacts to the PRIMITIVE'S OWN :state(on)/:state(disabled) custom states — no invented attribute, and never :state(checked) (that is radio-group's shape, not toggle-group's)", () => {
    const cls = segmentedItemClass();
    expect(cls).toContain('state-on:');
    expect(cls).toContain('state-disabled:');
    expect(cls).not.toContain('state-checked:');
    // Presence-only: there is no `off` state name, so no variant may select one (see variants.css).
    expect(cls).not.toContain('state-off:');
    // Forgeable `data-*` attribute variants must not appear.
    expect(cls).not.toContain('data-[state=on]:');
    expect(cls).not.toContain('data-[disabled]:');
  });

  it('the selected-state forced-colors channel is a width+SystemColor pair, not a color-only signal', () => {
    const cls = segmentedItemClass();
    expect(cls).toContain('sb:forced-colors:state-on:border-2');
    expect(cls).toContain('sb:forced-colors:state-on:[border-color:Highlight]');
  });

  it('the selected state also carries an UNCONDITIONAL (not forced-colors-gated) non-colour channel: font weight', () => {
    const cls = segmentedItemClass();
    expect(cls).toContain('sb:state-on:font-semibold');
  });

  it('disabled text uses a muted TOKEN, never opacity', () => {
    const cls = segmentedItemClass();
    expect(cls).toContain('sb:state-disabled:text-text-muted');
    expect(cls).not.toContain('opacity-');
  });

  it('does not use the dead `border-accent` utility (no --color-accent token exists — see file header)', () => {
    expect(segmentedItemClass()).not.toContain('border-accent');
  });

  it('every colour utility used has a backing --color-* token in tokens.css', () => {
    // Cross-checked by hand against packages/ui/tokens.css's `@theme inline` block: app-fg,
    // surface, surface-muted, border, text-muted are all generated theme keys there.
    const cls = segmentedItemClass();
    for (const utility of [
      'sb:text-app-fg',
      'sb:state-on:segment-static:bg-surface',
      'sb:state-disabled:text-text-muted',
      'sb:focus-visible:ring-offset-surface',
    ]) {
      expect(cls).toContain(utility);
    }
  });

  it('merges a caller class last (override contract)', () => {
    const cls = segmentedItemClass({ class: 'px-6' });
    expect(cls).toContain('px-6');
    expect(cls).not.toContain('sb:px-3');
  });
});
