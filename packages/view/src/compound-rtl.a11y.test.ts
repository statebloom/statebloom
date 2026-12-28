// StateBloom's RTL behaviour for RadioGroup (APG radiogroup: arrows move focus and select) and
// ToggleGroup (APG toolbar: arrows move focus only), two compound controls whose horizontal arrow
// keys carry a visual meaning. Both accept an ArrowRight/ArrowDown pair as "next"; under `dir=rtl`
// only the horizontal member inverts. The vertical member must not, because `direction` mirrors
// the inline axis only. This file asserts both, because inverting the wrong axis is the failure it
// guards against.
//
// Kept in its own file, separate from the per-control `*.a11y.test.ts` suites.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { defineRadioGroup, type RadioGroupElement } from './radio-group.js';
import { defineToggleGroup, type ToggleGroupElement } from './toggle-group.js';

beforeAll(() => {
  defineRadioGroup('sb');
  defineToggleGroup('sb');
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('dir');
});

const OPTIONS = [
  { label: 'Alpha', value: 'a' },
  { label: 'Beta', value: 'b' },
  { label: 'Gamma', value: 'c' },
] as const;

const key = (target: HTMLElement, k: string): void =>
  void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: k }));

function mountRadioGroup(): {
  changes: Array<{ value: string }>;
  radios: HTMLElement[];
} {
  const el = document.createElement('sb-radio-group') as RadioGroupElement;
  el.setAttribute('value', 'a');
  for (const option of OPTIONS) {
    const radio = document.createElement('sb-radio');
    radio.setAttribute('value', option.value);
    radio.textContent = option.label;
    el.append(radio);
  }
  const changes: Array<{ value: string }> = [];
  el.addEventListener('change', () => {
    changes.push({ value: el.value });
  });
  document.body.append(el);
  return { changes, radios: Array.from(el.querySelectorAll<HTMLElement>('[role="radio"]')) };
}

function mountToggleGroup(orientation?: 'vertical'): { toggles: HTMLElement[] } {
  const el = document.createElement('sb-toggle-group') as ToggleGroupElement;
  el.setAttribute('type', 'single');
  if (orientation) el.setAttribute('orientation', orientation);
  for (const option of OPTIONS) {
    const toggle = document.createElement('sb-toggle');
    toggle.setAttribute('value', option.value);
    toggle.textContent = option.label;
    el.append(toggle);
  }
  document.body.append(el);
  return { toggles: Array.from(el.querySelectorAll<HTMLElement>('[role="button"]')) };
}

describe('RadioGroup horizontal arrows under dir=rtl', () => {
  it('ArrowLeft selects the NEXT radio', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { changes, radios } = mountRadioGroup();
    key(radios[0]!, 'ArrowLeft');
    expect(changes.at(-1)?.value).toBe('b');
  });

  it('ArrowRight selects the PREVIOUS radio (wrapping)', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { changes, radios } = mountRadioGroup();
    key(radios[0]!, 'ArrowRight');
    expect(changes.at(-1)?.value).toBe('c');
  });

  it('ArrowDown/ArrowUp are unchanged under rtl (block axis is not mirrored)', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { changes, radios } = mountRadioGroup();
    key(radios[0]!, 'ArrowDown');
    expect(changes.at(-1)?.value).toBe('b');
    key(radios[1]!, 'ArrowUp');
    expect(changes.at(-1)?.value).toBe('a');
  });

  it('keeps the ltr mapping with no document direction', () => {
    const { changes, radios } = mountRadioGroup();
    key(radios[0]!, 'ArrowRight');
    expect(changes.at(-1)?.value).toBe('b');
  });
});

describe('ToggleGroup horizontal arrows under dir=rtl', () => {
  it('ArrowLeft moves focus to the NEXT toggle', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { toggles } = mountToggleGroup();
    toggles[0]!.focus();
    key(toggles[0]!, 'ArrowLeft');
    expect(document.activeElement).toBe(toggles[1]);
  });

  it('ArrowRight moves focus to the PREVIOUS toggle (wrapping)', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { toggles } = mountToggleGroup();
    toggles[0]!.focus();
    key(toggles[0]!, 'ArrowRight');
    expect(document.activeElement).toBe(toggles[2]);
  });

  it('ArrowDown/ArrowUp of a vertical group are unchanged under rtl (block axis is not mirrored)', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { toggles } = mountToggleGroup('vertical');
    toggles[0]!.focus();
    key(toggles[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(toggles[1]);
    key(toggles[1]!, 'ArrowUp');
    expect(document.activeElement).toBe(toggles[0]);
  });

  it('Home/End are unchanged under rtl (they mean first/last in reading order, not left/right)', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { toggles } = mountToggleGroup();
    toggles[1]!.focus();
    key(toggles[1]!, 'Home');
    expect(document.activeElement).toBe(toggles[0]);
    key(toggles[0]!, 'End');
    expect(document.activeElement).toBe(toggles[2]);
  });

  it('keeps the ltr mapping with no document direction', () => {
    const { toggles } = mountToggleGroup();
    toggles[0]!.focus();
    key(toggles[0]!, 'ArrowRight');
    expect(document.activeElement).toBe(toggles[1]);
  });
});
