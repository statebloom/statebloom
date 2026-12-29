// Integration coverage: mounts the unmodified `ToggleGroupElement`/`ToggleElement` from
// `@statebloom/view` with `segmentedItemClass()`/`segmentedControlClass()` applied through the
// `class` attribute passthrough, and proves the composition changes nothing about the primitive's
// own role/keyboard/`data-state` contract while adding the segmented control's visual affordances.
// The segmented control is styling only (see `segmented-control.ts`'s file header);
// `toggle-group.a11y.test.ts` in @statebloom/view covers the primitive itself.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  defineToggleGroup,
  ToggleGroupElement,
  type CompoundHostElement,
} from '@statebloom/view/primitives';
import { segmentedControlClass, segmentedItemClass } from './segmented-control.js';

beforeAll(() => {
  // Distinct prefix from both toggle-group.a11y.test.ts's own 'sb' registration and any other
  // suite in this package, per `defineElement`'s one-constructor-per-tag guard.
  defineToggleGroup('sb-seg');
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Option {
  readonly disabled?: boolean;
  readonly label: string;
  readonly value: string;
}

const DEFAULT_OPTIONS: readonly Option[] = [
  { label: 'Day', value: 'day' },
  { label: 'Week', value: 'week' },
  { disabled: true, label: 'Month', value: 'month' },
];

function mount(
  options: readonly Option[] = DEFAULT_OPTIONS,
  value?: string,
  styled = true
): ToggleGroupElement {
  const el = document.createElement('sb-seg-toggle-group') as ToggleGroupElement;
  el.setAttribute('type', 'single');
  if (styled) el.className = segmentedControlClass();
  if (value !== undefined) el.setAttribute('value', value);
  for (const option of options) {
    const toggle = document.createElement('sb-seg-toggle');
    if (styled) toggle.className = segmentedItemClass();
    toggle.setAttribute('value', option.value);
    if (option.disabled) toggle.setAttribute('disabled', '');
    toggle.textContent = option.label;
    el.append(toggle);
  }
  document.body.append(el);
  return el;
}

describe('segmented control composition — role/aria/custom states match the plain primitive', () => {
  it('the Root exposes role=toolbar and each segment exposes role=button + aria-pressed, exactly as the plain primitive does', () => {
    const el = mount();
    expect(el.getAttribute('role')).toBe('toolbar');
    const segments = Array.from(el.querySelectorAll<HTMLElement>('[role="button"]'));
    expect(segments).toHaveLength(3);
    for (const segment of segments) {
      expect(segment.getAttribute('aria-pressed')).toBe('false');
    }
  });

  it(':state(on)/:state(disabled)/aria-disabled reflect exactly as toggle-group.ts implements — this module adds no attribute', () => {
    const el = mount(DEFAULT_OPTIONS, 'week');
    const segments = Array.from(el.querySelectorAll<CompoundHostElement>('[role="button"]'));
    expect(segments[1]!.hasCustomState('on')).toBe(true);
    expect(segments[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(segments[2]!.getAttribute('aria-disabled')).toBe('true');
    expect(segments[2]!.hasCustomState('disabled')).toBe(true);
  });

  it('the segment class list is present on every toggle and includes the forced-colors selected-state channel', () => {
    const el = mount();
    const segments = Array.from(el.querySelectorAll<HTMLElement>('[role="button"]'));
    for (const segment of segments) {
      expect(segment.className).toContain('state-on:');
      expect(segment.className).toContain('sb:forced-colors:state-on:border-2');
    }
  });

  it('appearance-only proof: a styled group and a plain (unstyled) group expose the IDENTICAL set of ARIA/data attribute NAMES and values — only `class` differs', () => {
    const styled = mount(DEFAULT_OPTIONS, 'week', true);
    const plain = mount(DEFAULT_OPTIONS, 'week', false);
    expect(styled.getAttribute('role')).toBe(plain.getAttribute('role'));
    expect(styled.className).not.toBe('');
    expect(plain.className).toBe('');

    const styledSegments = Array.from(
      styled.querySelectorAll<CompoundHostElement>('[role="button"]')
    );
    const plainSegments = Array.from(
      plain.querySelectorAll<CompoundHostElement>('[role="button"]')
    );
    expect(styledSegments).toHaveLength(plainSegments.length);
    for (let i = 0; i < styledSegments.length; i++) {
      const a = styledSegments[i]!;
      const b = plainSegments[i]!;
      for (const attr of ['role', 'aria-pressed', 'aria-disabled', 'tabindex']) {
        expect(a.getAttribute(attr)).toBe(b.getAttribute(attr));
      }
      // State is exposed as custom states, not attributes, so the appearance-only proof compares them.
      for (const state of ['on', 'disabled']) {
        expect(a.hasCustomState(state)).toBe(b.hasCustomState(state));
      }
      // The only observable difference is the class attribute itself.
      expect(a.className).not.toBe('');
      expect(b.className).toBe('');
    }
  });
});

describe('segmented control composition — one interactive element per segment, it IS the whole segment', () => {
  it('the toggle element itself is the sole focusable/interactive node — no nested control', () => {
    const el = mount();
    const first = el.querySelector<HTMLElement>('[role="button"]');
    if (!first) throw new Error('segment not rendered');
    expect(
      first.querySelectorAll('button, input, [tabindex]:not([role="button"]), a[href]')
    ).toHaveLength(0);
    expect(first.className).toContain('sb:focus-visible:ring-focus');
  });

  it('clicking a segment selects it — the same click path the plain primitive uses', () => {
    const el = mount();
    const segments = Array.from(el.querySelectorAll<CompoundHostElement>('[role="button"]'));
    segments[1]!.click();
    expect(el.value).toBe('week');
    expect(segments[1]!.hasCustomState('on')).toBe(true);
  });

  it('clicking the selected segment DESELECTS it — the deselectable behavior toggle-group.ts documents', () => {
    const el = mount(DEFAULT_OPTIONS, 'week');
    const segments = Array.from(el.querySelectorAll<CompoundHostElement>('[role="button"]'));
    segments[1]!.click();
    expect(el.value).toBe('');
    expect(segments[1]!.hasCustomState('on')).toBe(false);
  });

  it('a disabled segment rejects click activation, same as the plain primitive', () => {
    const el = mount();
    const segments = Array.from(el.querySelectorAll<HTMLElement>('[role="button"]'));
    segments[2]!.click();
    expect(el.value).toBe('');
  });

  it('ArrowRight moves DOM focus only — it does not select (APG toolbar model)', () => {
    const el = mount();
    const segments = Array.from(el.querySelectorAll<HTMLElement>('[role="button"]'));
    segments[0]!.focus();
    segments[0]!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    expect(document.activeElement).toBe(segments[1]);
    expect(el.value).toBe('');
  });
});

describe('segmented control composition — no fixed height, reflow-safe layout', () => {
  it('neither the group nor a segment class sets a fixed height utility', () => {
    const el = mount();
    const segment = el.querySelector<HTMLElement>('[role="button"]');
    expect(el.className).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
    expect(segment?.className).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
  });

  it('the group wraps (flex-wrap) rather than forcing a fixed column layout', () => {
    const el = mount();
    expect(el.className).toContain('sb:flex-wrap');
  });
});
