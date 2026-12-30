// a11y coverage for the generic Card primitive. A Card is a non-interactive surface container: the
// a11y contract is that it stays out of the accessibility tree (no bogus role/tabindex that would
// trap focus or announce a phantom widget) and simply renders its children.
// `cn` merges Tailwind conflicts only once the merge entry is loaded (a host does so at boot).
import './merge.js';
import { afterEach, describe, expect, it } from 'vitest';
import { html, render } from '@statebloom/view';
import { card, cardClass } from './card.js';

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

describe('card — semantics', () => {
  it('renders a plain container div with no role/tabindex (stays out of the a11y tree)', () => {
    const el = mount(card({}, html`<p>Body</p>`));
    expect(el.tagName).toBe('DIV');
    expect(el.hasAttribute('role')).toBe(false);
    expect(el.hasAttribute('tabindex')).toBe(false);
  });

  it('renders children', () => {
    const el = mount(card({ tone: 'neutral' }, html`<h3>Title</h3>`, html`<p>Body</p>`));
    expect(el.querySelector('h3')?.textContent).toBe('Title');
    expect(el.querySelector('p')?.textContent).toBe('Body');
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(mount(card({ testId: 'plan.card' }, 'x')).getAttribute('data-testid')).toBe('plan.card');
    expect(mount(card({}, 'x')).hasAttribute('data-testid')).toBe(false);
  });
});

describe('cardClass — tone mapping (bridged @theme utilities only)', () => {
  it('defaults to the neutral surface card', () => {
    const cls = cardClass({});
    expect(cls).toContain('sb:bg-surface');
    expect(cls).toContain('sb:border-border');
    expect(cls).toContain('sb:rounded-surface');
  });

  it('maps each tone to its token family', () => {
    expect(cardClass({ tone: 'info' })).toContain('sb:bg-info-soft');
    expect(cardClass({ tone: 'success' })).toContain('sb:bg-success-soft');
    expect(cardClass({ tone: 'warning' })).toContain('sb:bg-warning-soft');
    expect(cardClass({ tone: 'destructive' })).toContain('sb:bg-destructive-soft');
  });

  it('appends escape-hatch class last', () => {
    expect(cardClass({ class: 'flex gap-2' }).endsWith('flex gap-2')).toBe(true);
  });

  // The override contract via tailwind-merge: a conflicting consumer utility wins outright.
  it('lets a conflicting consumer utility deterministically win the primitive default', () => {
    const cls = cardClass({ class: 'shadow-none' });
    expect(cls).toContain('shadow-none');
    expect(cls).not.toContain('shadow-sm');
  });
});

describe('cardClass — size mapping', () => {
  it('defaults to md padding (p-4, 16px)', () => {
    expect(cardClass({})).toContain('sb:p-4');
  });

  it('maps each size to its own padding step, all on the 4px rhythm', () => {
    expect(cardClass({ size: 'sm' })).toContain('sb:p-3');
    expect(cardClass({ size: 'md' })).toContain('sb:p-4');
    expect(cardClass({ size: 'lg' })).toContain('sb:p-6');
  });

  it('lets a conflicting consumer padding override win over the size default', () => {
    const cls = cardClass({ size: 'lg', class: 'p-0' });
    expect(cls.split(' ')).toContain('p-0');
    expect(cls.split(' ')).not.toContain('sb:p-6');
  });
});

// Same distinguishability contract as badge.ts (shared tone vocabulary).
describe('cardClass — forced-colors tone distinguishability', () => {
  it('gives every tone a forced-colors border-style class, and no two tones share the same combination', () => {
    const tones = ['neutral', 'info', 'success', 'warning', 'destructive'] as const;
    const forcedColorsSignatures = tones.map((tone) => {
      const cls = cardClass({ tone });
      const matches = cls.match(/forced-colors:\S+/g) ?? [];
      expect(
        matches.length,
        `${tone} must carry at least one forced-colors: class`
      ).toBeGreaterThan(0);
      return matches.sort().join(' ');
    });
    expect(new Set(forcedColorsSignatures).size).toBe(tones.length);
  });
});

describe('cardClass — print tone distinguishability', () => {
  it('gives every tone print: cues, and no two tones share the same combination', () => {
    const tones = ['neutral', 'info', 'success', 'warning', 'destructive'] as const;
    const signatures = tones.map((tone) => {
      const matches = cardClass({ tone }).match(/print:\S+/g) ?? [];
      expect(matches.length, `${tone} must carry at least one print: class`).toBeGreaterThan(0);
      return matches.sort().join(' ');
    });
    expect(new Set(signatures).size).toBe(tones.length);
  });

  it('never introduces print-color-adjust or forced-color-adjust', () => {
    for (const tone of ['neutral', 'info', 'success', 'warning', 'destructive'] as const) {
      expect(cardClass({ tone })).not.toMatch(/print-color-adjust|forced-color-adjust/);
    }
  });
});

describe('card — print', () => {
  it('never splits across printed pages', () => {
    expect(cardClass()).toContain('sb:print:break-inside-avoid');
    // the override contract still lets a consumer replace it
    expect(cardClass({ class: 'print:break-inside-auto' })).not.toContain(
      'sb:print:break-inside-avoid'
    );
  });
});
