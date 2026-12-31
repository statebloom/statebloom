// Integration coverage: mounts the unmodified `RadioGroupElement`/`RadioElement` from
// `@statebloom/view` with `radioCardClass()`/`radioGroupCardClass()` applied through the `class`
// attribute passthrough, and proves the composition changes nothing about the primitive's own
// behavior/ARIA contract while adding the card's visual affordances. The card is styling only (see
// `radio-card.ts`'s file header); `packages/view/src/radio-group.a11y.test.ts` covers the primitive
// itself.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  defineRadioGroup,
  RadioGroupElement,
  type CompoundHostElement,
} from '@statebloom/view/primitives';
import { radioCardClass, radioGroupCardClass } from './radio-card.js';

beforeAll(() => {
  defineRadioGroup('sb-card'); // distinct prefix from radio-group.a11y.test.ts's own 'sb' registration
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
  { label: 'Free', value: 'free' },
  { label: 'Pro', value: 'pro' },
  { disabled: true, label: 'Enterprise', value: 'enterprise' },
];

function mount(options: readonly Option[] = DEFAULT_OPTIONS, value?: string): RadioGroupElement {
  const el = document.createElement('sb-card-radio-group') as RadioGroupElement;
  el.className = radioGroupCardClass();
  if (value !== undefined) el.setAttribute('value', value);
  for (const option of options) {
    const radio = document.createElement('sb-card-radio');
    radio.className = radioCardClass();
    radio.setAttribute('value', option.value);
    if (option.disabled) radio.setAttribute('disabled', '');
    radio.textContent = option.label;
    el.append(radio);
  }
  document.body.append(el);
  return el;
}

describe('radio card composition — role/aria/custom states match the plain primitive', () => {
  it('the Root exposes role=radiogroup and each card exposes role=radio + aria-checked, exactly as the plain primitive does', () => {
    const el = mount();
    expect(el.getAttribute('role')).toBe('radiogroup');
    const radios = Array.from(el.querySelectorAll<HTMLElement>('[role="radio"]'));
    expect(radios).toHaveLength(3);
    for (const radio of radios) {
      expect(radio.getAttribute('aria-checked')).toBe('false');
    }
  });

  it(':state(checked)/:state(disabled)/aria-disabled reflect exactly as radio-group.ts implements — this module adds no attribute', () => {
    const el = mount(DEFAULT_OPTIONS, 'pro');
    const radios = Array.from(el.querySelectorAll<CompoundHostElement>('[role="radio"]'));
    expect(radios[1]!.hasCustomState('checked')).toBe(true);
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    expect(radios[2]!.getAttribute('aria-disabled')).toBe('true');
    expect(radios[2]!.hasCustomState('disabled')).toBe(true);
  });

  it('the card class list is present on every radio and includes the forced-colors selected-state channel', () => {
    const el = mount();
    const radios = Array.from(el.querySelectorAll<HTMLElement>('[role="radio"]'));
    for (const radio of radios) {
      expect(radio.className).toContain('state-checked:');
      expect(radio.className).toContain('sb:forced-colors:state-checked:border-2');
    }
  });
});

describe('radio card composition — one interactive element per card, it IS the whole card', () => {
  it('the radio element itself is the sole focusable/interactive node — no nested control', () => {
    const el = mount();
    const first = el.querySelector<HTMLElement>('[role="radio"]');
    if (!first) throw new Error('radio not rendered');
    expect(first.querySelectorAll('button, input, [tabindex], a[href]')).toHaveLength(0);
    // The card's own class carries the focus ring directly; no has-[:focus-visible] indirection is
    // needed (see `radio-card.ts`'s file header).
    expect(first.className).toContain('sb:focus-visible:ring-focus');
  });

  it('clicking the card selects it — the same click path the plain primitive uses', () => {
    const el = mount();
    const radios = Array.from(el.querySelectorAll<HTMLElement>('[role="radio"]'));
    radios[1]!.click();
    expect(el.value).toBe('pro');
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
  });

  it('a disabled card rejects click activation, same as the plain primitive', () => {
    const el = mount();
    const radios = Array.from(el.querySelectorAll<HTMLElement>('[role="radio"]'));
    radios[2]!.click();
    expect(el.value).toBe('');
  });
});

describe('radio card composition — no fixed height, reflow-safe layout', () => {
  it('neither the group nor a card class sets a fixed height utility', () => {
    const el = mount();
    const radio = el.querySelector<HTMLElement>('[role="radio"]');
    expect(el.className).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
    expect(radio?.className).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
  });

  it('the group is an intrinsic auto-fit grid that collapses to one column when two cards do not fit', () => {
    const el = mount();
    expect(el.className).not.toContain('sb:@container');
    expect(el.className).toContain('grid-cols-[repeat(auto-fit,');
  });
});
