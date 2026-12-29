// a11y coverage for the generic Badge primitive. A Badge is a non-interactive inline label: it must
// render as a plain <span> that stays out of the accessibility tree (no bogus role) and exposes its
// text as content a screen reader reads inline.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@statebloom/view';
import { page } from 'vitest/browser';
import { badge, badgeClass, defineBadge } from './badge.js';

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

describe('badge — semantics', () => {
  it('renders a plain inline <span> with no role (stays out of the a11y tree)', () => {
    const el = mount(badge({}, '3 pending'));
    expect(el.tagName).toBe('SPAN');
    expect(el.hasAttribute('role')).toBe(false);
    expect(el.textContent?.trim()).toBe('3 pending');
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(mount(badge({ testId: 'plan.badge' }, 'x')).getAttribute('data-testid')).toBe(
      'plan.badge'
    );
    expect(mount(badge({}, 'x')).hasAttribute('data-testid')).toBe(false);
  });

  it('applies aria-label passthrough, and omits it when absent', () => {
    expect(
      mount(badge({ label: 'outbox-worker state: closed' }, 'CLOSED')).getAttribute('aria-label')
    ).toBe('outbox-worker state: closed');
    expect(mount(badge({}, 'x')).hasAttribute('aria-label')).toBe(false);
  });
});

describe('badgeClass — tone mapping (bridged @theme utilities only)', () => {
  it('defaults to the neutral tone', () => {
    const cls = badgeClass({});
    expect(cls).toContain('sb:bg-neutral-soft');
    expect(cls).toContain('sb:text-neutral-soft-text');
    expect(cls).toContain('sb:rounded-[var(--sb-radius-sm)]');
    expect(cls).toContain('sb:text-xs');
  });

  // Neutral's border uses the certified >=3:1 border-control token, not the faint
  // neutral-soft-border: a colored tone's border already reads distinctly against its own tinted
  // background, but neutral has no color to lean on.
  it('gives the neutral tone a border-control edge, not the faint neutral-soft-border', () => {
    const cls = badgeClass({ tone: 'neutral' });
    expect(cls).toContain('sb:border-border-control');
    expect(cls).not.toContain('border-neutral-soft-border');
  });

  it('maps each tone to its token family', () => {
    expect(badgeClass({ tone: 'info' })).toContain('sb:bg-info-soft');
    expect(badgeClass({ tone: 'success' })).toContain('sb:bg-success-soft');
    expect(badgeClass({ tone: 'warning' })).toContain('sb:bg-warning-soft');
    expect(badgeClass({ tone: 'destructive' })).toContain('sb:bg-destructive-soft');
  });

  it('appends escape-hatch class last', () => {
    expect(badgeClass({ class: 'text-[10px] py-0' }).endsWith('text-[10px] py-0')).toBe(true);
  });

  // The override contract via tailwind-merge: a conflicting consumer utility wins outright.
  it('lets a conflicting consumer utility deterministically win the primitive default', () => {
    const cls = badgeClass({ class: 'rounded-none' });
    expect(cls).toContain('rounded-none');
    expect(cls).not.toContain('sb:rounded-[var(--sb-radius-sm)]');
  });
});

// Every tone carries a `forced-colors:` border-style/decoration signal distinct from its neighbors,
// so tone still reads once forced-colors mode replaces every `-soft*` color.
describe('badgeClass — forced-colors tone distinguishability', () => {
  it('gives every tone a forced-colors border-style class, and no two tones share the same combination', () => {
    const tones = ['neutral', 'info', 'success', 'warning', 'destructive'] as const;
    const forcedColorsSignatures = tones.map((tone) => {
      const cls = badgeClass({ tone });
      const matches = cls.match(/forced-colors:\S+/g) ?? [];
      expect(
        matches.length,
        `${tone} must carry at least one forced-colors: class`
      ).toBeGreaterThan(0);
      return matches.sort().join(' ');
    });
    expect(new Set(forcedColorsSignatures).size).toBe(tones.length);
  });

  it('never opts out of forced-colors via forced-color-adjust', () => {
    for (const tone of ['neutral', 'info', 'success', 'warning', 'destructive'] as const) {
      expect(badgeClass({ tone })).not.toContain('forced-color-adjust');
    }
  });
});

describe('badgeClass — print tone distinguishability', () => {
  it('gives every tone print: cues, and no two tones share the same combination', () => {
    const tones = ['neutral', 'info', 'success', 'warning', 'destructive'] as const;
    const signatures = tones.map((tone) => {
      const matches = badgeClass({ tone }).match(/print:\S+/g) ?? [];
      expect(matches.length, `${tone} must carry at least one print: class`).toBeGreaterThan(0);
      return matches.sort().join(' ');
    });
    expect(new Set(signatures).size).toBe(tones.length);
  });

  it('never introduces print-color-adjust or forced-color-adjust', () => {
    for (const tone of ['neutral', 'info', 'success', 'warning', 'destructive'] as const) {
      expect(badgeClass({ tone })).not.toMatch(/print-color-adjust|forced-color-adjust/);
    }
  });
});

// ARIA 1.2 prohibits naming a `generic` element, so `aria-label` on a role-less `<span>` may be
// ignored by assistive technology.
describe('badge — a named badge carries a role that permits naming', () => {
  it('gives a badge with a label role="img", and an unnamed badge no role', () => {
    const named = mount(badge({ label: 'outbox-worker state: closed' }, 'CLOSED'));
    expect(named.getAttribute('role')).toBe('img');
    expect(named.getAttribute('aria-label')).toBe('outbox-worker state: closed');
    expect(mount(badge({}, 'x')).hasAttribute('role')).toBe(false);
  });
});

describe('a badge with an empty label', () => {
  it.each([
    ['badge()', () => mount(badge({ label: '' }, '3 pending'))],
    [
      '<sb-badge>',
      () => {
        defineBadge();
        document.body.innerHTML = '<sb-badge label="">3 pending</sb-badge>';
        return document.querySelector('sb-badge')!;
      },
    ],
  ])('from %s is text, and no image without a name', (_form, make) => {
    const el = make();
    expect(el.hasAttribute('role')).toBe(false);
    expect(el.hasAttribute('aria-label')).toBe(false);
    expect(page.getByRole('img').elements()).toEqual([]);
    expect(page.getByText('3 pending').element()).toBe(el);
  });
});
