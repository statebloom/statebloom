// a11y coverage for the generic Progress primitive. Asserts the WAI-ARIA APG "progressbar" pattern
// contract for both determinate and indeterminate modes: the `role="progressbar"` + `aria-label`
// accessible-name pair always present, `aria-valuenow`/`aria-valuemin`/`aria-valuemax` present and
// clamped in determinate mode, and, as the ARIA-correct indeterminate signal, `aria-valuenow` absent
// (not an empty string) in indeterminate mode.
import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@statebloom/view';
import { progress, progressClass } from './progress.js';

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

describe('progress — determinate semantics', () => {
  it('renders role="progressbar" with clamped aria-value* and a fill width', () => {
    const el = mount(progress({ label: 'Uploading', value: 30, max: 100 }));
    expect(el.getAttribute('role')).toBe('progressbar');
    expect(el.getAttribute('aria-label')).toBe('Uploading');
    expect(el.getAttribute('aria-valuenow')).toBe('30');
    expect(el.getAttribute('aria-valuemin')).toBe('0');
    expect(el.getAttribute('aria-valuemax')).toBe('100');
    expect(el.getAttribute('data-state')).toBe('determinate');
    const fill = el.firstElementChild as HTMLElement;
    expect(fill.style.width).toBe('30%');
  });

  it('honors a custom max', () => {
    const el = mount(progress({ label: 'Uploading', value: 5, max: 20 }));
    expect(el.getAttribute('aria-valuenow')).toBe('5');
    expect(el.getAttribute('aria-valuemax')).toBe('20');
    const fill = el.firstElementChild as HTMLElement;
    expect(fill.style.width).toBe('25%');
  });

  it('clamps value above max down to max', () => {
    const el = mount(progress({ label: 'Uploading', value: 150, max: 100 }));
    expect(el.getAttribute('aria-valuenow')).toBe('100');
    const fill = el.firstElementChild as HTMLElement;
    expect(fill.style.width).toBe('100%');
  });

  it('clamps a negative value up to 0', () => {
    const el = mount(progress({ label: 'Uploading', value: -10, max: 100 }));
    expect(el.getAttribute('aria-valuenow')).toBe('0');
    const fill = el.firstElementChild as HTMLElement;
    expect(fill.style.width).toBe('0%');
  });
});

describe('progress — indeterminate semantics', () => {
  it('renders role="progressbar" with NO aria-valuenow (the ARIA-correct indeterminate signal)', () => {
    const el = mount(progress({ label: 'Working', indeterminate: true }));
    expect(el.getAttribute('role')).toBe('progressbar');
    expect(el.getAttribute('aria-label')).toBe('Working');
    expect(el.getAttribute('data-state')).toBe('indeterminate');
    expect(el.hasAttribute('aria-valuenow')).toBe(false);
    expect(el.hasAttribute('aria-valuemin')).toBe(false);
    expect(el.hasAttribute('aria-valuemax')).toBe(false);
  });

  it('animates the fill via opacity (animate-pulse) and respects prefers-reduced-motion', () => {
    const el = mount(progress({ label: 'Working', indeterminate: true }));
    const fill = el.firstElementChild as HTMLElement;
    expect(fill.className).toContain('sb:animate-pulse');
    expect(fill.className).toContain('sb:motion-reduce:animate-none');
  });
});

describe('progress — override contract & testId passthrough', () => {
  it('merges a caller class onto the track last (override contract)', () => {
    const el = mount(progress({ label: 'Uploading', value: 30, class: 'h-8' }));
    expect(el.className).toContain('h-8');
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(mount(progress({ label: 'Uploading', testId: 'gallery.progress' })).dataset.testid).toBe(
      'gallery.progress'
    );
    expect(mount(progress({ label: 'Uploading' })).hasAttribute('data-testid')).toBe(false);
  });
});

describe('progress — tone', () => {
  it('changes colour only: the ARIA contract is the same with a tone', () => {
    const el = mount(progress({ label: 'Upload failed', tone: 'destructive', value: 30 }));
    expect(el.getAttribute('aria-label')).toBe('Upload failed');
    expect(el.getAttribute('aria-valuenow')).toBe('30');
    expect((el.firstElementChild as HTMLElement).style.width).toBe('30%');
  });
});

describe('progressClass — size mapping (bridged @theme utilities only)', () => {
  it('defaults to the md height', () => {
    const cls = progressClass({});
    expect(cls).toContain('sb:h-2');
  });

  it('maps each size to its height', () => {
    expect(progressClass({ size: 'sm' })).toContain('sb:h-1');
    expect(progressClass({ size: 'lg' })).toContain('sb:h-3');
  });

  it('appends escape-hatch class last', () => {
    expect(progressClass({ class: 'h-8' }).endsWith('h-8')).toBe(true);
  });
});

describe('progress — non-finite input', () => {
  it('a NaN value (done/total with total=0) emits a finite aria-valuenow and no NaN in style', () => {
    const bar = mount(progress({ label: 'Upload', value: 0 / 0 }));
    expect(bar.getAttribute('aria-valuenow')).toBe('0');
    const fill = bar.querySelector('div')!;
    expect(fill.style.length).toBe(1);
    expect(fill.style.width).toBe('0%');
  });

  it('falls back to max 100 for a non-finite or non-positive max', () => {
    expect(
      mount(progress({ label: 'a', max: Number.NaN, value: 50 })).getAttribute('aria-valuemax')
    ).toBe('100');
    expect(mount(progress({ label: 'b', max: 0, value: 50 })).getAttribute('aria-valuemax')).toBe(
      '100'
    );
  });
});
