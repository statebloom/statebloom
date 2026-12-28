// a11y + behavior coverage for the compound RadioGroup. The asserted behaviors are the
// parts+context contract (Root provides context -> the radio part consumes + owns its own DOM), the
// APG radiogroup keyboard model (roving tabindex, arrow keys move focus and select, Space selects
// the focused radio, disabled radios are skipped), form-value contribution, aria wiring, and no
// cross-instance selection leakage. Modeled on `overlays/select.a11y.test.ts` (plain DOM
// assertions, no @testing-library).
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import type { CompoundHostElement } from './compound-host-element.js';
import { defineRadioGroup, RadioGroupElement } from './radio-group.js';

beforeAll(() => {
  // Idempotent + guarded (defineElement) — registers sb-radio-group / sb-radio.
  defineRadioGroup('sb');
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  changes: Array<{ value: string }>;
  el: RadioGroupElement;
  radios: CompoundHostElement[];
}

interface MountOptions {
  disabled?: boolean;
  name?: string;
  options?: ReadonlyArray<{ disabled?: boolean; label: string; value: string }>;
  value?: string;
}

const DEFAULT_OPTIONS: ReadonlyArray<{ disabled?: boolean; label: string; value: string }> = [
  { label: 'Alpha', value: 'a' },
  { label: 'Beta', value: 'b' },
  { label: 'Gamma', value: 'c' },
];

function mount(options: MountOptions = {}): Mounted {
  const opts = options.options ?? DEFAULT_OPTIONS;
  const el = document.createElement('sb-radio-group') as RadioGroupElement;
  if (options.value !== undefined) el.setAttribute('value', options.value);
  if (options.name !== undefined) el.setAttribute('name', options.name);
  if (options.disabled) el.setAttribute('disabled', '');

  for (const option of opts) {
    const radio = document.createElement('sb-radio');
    radio.setAttribute('value', option.value);
    if (option.disabled) radio.setAttribute('disabled', '');
    radio.textContent = option.label;
    el.append(radio);
  }

  const changes: Array<{ value: string }> = [];
  el.addEventListener('change', () => {
    changes.push({ value: el.value });
  });

  // Root connects (and provides context) before its children in tree order — append the whole subtree.
  document.body.append(el);

  const radios = Array.from(el.querySelectorAll<CompoundHostElement>('[role="radio"]'));
  return { changes, el, radios };
}

const key = (target: HTMLElement, k: string): void =>
  void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: k }));

/** Enable or disable the `<fieldset>` around `el`, and put it into one first if it is in none. */
function setFieldsetDisabled(el: HTMLElement, disabled: boolean): void {
  let fieldset = el.closest('fieldset');
  if (fieldset === null) {
    fieldset = document.createElement('fieldset');
    el.replaceWith(fieldset);
    fieldset.append(el);
  }
  fieldset.disabled = disabled;
}

describe('RadioGroup — parts + context wiring', () => {
  it('the Root provides context so radios pick up role + aria-checked', () => {
    const { el, radios } = mount();
    expect(el.getAttribute('role')).toBe('radiogroup');
    expect(radios).toHaveLength(3);
    for (const radio of radios) {
      expect(radio.getAttribute('role')).toBe('radio');
      expect(radio.getAttribute('aria-checked')).toBe('false');
    }
  });

  it('a radio with no RadioGroup Root ancestor is inert (no context answered)', () => {
    const orphan = document.createElement('sb-radio');
    orphan.setAttribute('value', 'x');
    orphan.textContent = 'Orphan';
    document.body.append(orphan);
    expect(orphan.getAttribute('role')).toBeNull();
  });
});

describe('RadioGroup — `disabled` property of a radio', () => {
  it('disables the radio and enables it again, as the attribute does', () => {
    const { el, radios } = mount();
    const radio = radios[1] as CompoundHostElement & { disabled: boolean };
    radio.disabled = true;
    expect(radio.getAttribute('aria-disabled')).toBe('true');
    radio.click();
    expect(el.value).toBe('');
    radio.disabled = false;
    radio.click();
    expect(el.value).toBe('b');
  });
});

describe('RadioGroup — roving tabindex', () => {
  it('with nothing selected, the first enabled radio is the sole tab stop', () => {
    const { radios } = mount();
    expect(radios[0]!.getAttribute('tabindex')).toBe('0');
    expect(radios[1]!.getAttribute('tabindex')).toBe('-1');
    expect(radios[2]!.getAttribute('tabindex')).toBe('-1');
  });

  it('skips a disabled first item — the first ENABLED radio becomes the tab stop', () => {
    const { radios } = mount({
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { label: 'Beta', value: 'b' },
        { label: 'Gamma', value: 'c' },
      ],
    });
    expect(radios[0]!.getAttribute('tabindex')).toBe('-1');
    expect(radios[1]!.getAttribute('tabindex')).toBe('0');
    expect(radios[2]!.getAttribute('tabindex')).toBe('-1');
  });

  it('the checked radio becomes the sole tab stop when a value is controlled', () => {
    const { radios } = mount({ value: 'b' });
    expect(radios[0]!.getAttribute('tabindex')).toBe('-1');
    expect(radios[1]!.getAttribute('tabindex')).toBe('0');
    expect(radios[2]!.getAttribute('tabindex')).toBe('-1');
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
  });

  const tabindexes = (el: HTMLElement): Array<string | null> =>
    Array.from(el.querySelectorAll('[role="radio"]'), (r) => r.getAttribute('tabindex'));

  it('an unmatched value leaves the first enabled radio as the Tab stop', () => {
    const { el } = mount({ value: 'zzz' });
    expect(tabindexes(el)).toEqual(['0', '-1', '-1']);
  });

  it('removing the selected radio moves the Tab stop to the first enabled radio', () => {
    const { el, radios } = mount({ value: 'b' });
    expect(tabindexes(el)).toEqual(['-1', '0', '-1']);
    radios[1]!.remove();
    expect(tabindexes(el)).toEqual(['0', '-1']);
  });

  it('a disabled selected radio hands the Tab stop to the first enabled radio', () => {
    const { el } = mount({
      value: 'a',
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { label: 'Beta', value: 'b' },
      ],
    });
    expect(tabindexes(el)).toEqual(['-1', '0']);
  });

  it('a group with no enabled radio has no Tab stop', () => {
    const { el } = mount({
      value: 'zzz',
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    expect(tabindexes(el)).toEqual(['-1', '-1']);
  });

  it('radios registering one at a time end with the Tab stop on the selected radio', () => {
    const el = document.createElement('sb-radio-group');
    el.setAttribute('value', 'c');
    document.body.append(el);
    for (const value of ['a', 'b', 'c']) {
      const radio = document.createElement('sb-radio');
      radio.setAttribute('value', value);
      el.append(radio);
    }
    expect(tabindexes(el)).toEqual(['-1', '-1', '0']);
  });
});

describe('RadioGroup — arrow-key navigation (moves focus AND selects)', () => {
  it('ArrowDown/ArrowRight move to + select the next radio, wrapping at the end', () => {
    const { radios, el } = mount();
    radios[0]!.focus();
    key(radios[0]!, 'ArrowDown');
    expect(el.value).toBe('b');
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    expect(radios[0]!.getAttribute('aria-checked')).toBe('false');
    expect(document.activeElement).toBe(radios[1]);

    key(radios[1]!, 'ArrowRight');
    expect(el.value).toBe('c');
    expect(document.activeElement).toBe(radios[2]);

    key(radios[2]!, 'ArrowDown'); // wraps back to the first
    expect(el.value).toBe('a');
    expect(document.activeElement).toBe(radios[0]);
  });

  it('ArrowUp/ArrowLeft move to + select the previous radio, wrapping at the start', () => {
    const { radios, el } = mount();
    radios[0]!.focus();
    key(radios[0]!, 'ArrowUp'); // wraps to the last
    expect(el.value).toBe('c');
    expect(document.activeElement).toBe(radios[2]);

    key(radios[2]!, 'ArrowLeft');
    expect(el.value).toBe('b');
    expect(document.activeElement).toBe(radios[1]);
  });

  it('skips disabled radios during arrow navigation', () => {
    const { radios, el } = mount({
      options: [
        { label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
        { label: 'Gamma', value: 'c' },
      ],
    });
    radios[0]!.focus();
    key(radios[0]!, 'ArrowDown'); // skip disabled Beta -> Gamma
    expect(el.value).toBe('c');
    expect(document.activeElement).toBe(radios[2]);
  });

  it('arrows from a focused disabled radio select its enabled neighbours (#930)', async () => {
    const { el, radios } = mount({
      options: ['a', 'b', 'c', 'd'].map((value) => ({
        disabled: value === 'c',
        label: `Option ${value}`,
        value,
      })),
      value: 'a',
    });
    for (const [arrow, value, target] of [
      ['{ArrowDown}', 'd', 3],
      ['{ArrowUp}', 'b', 1],
    ] as const) {
      await userEvent.click(radios[2]!, { force: true });
      expect(document.activeElement).toBe(radios[2]);
      await userEvent.keyboard(arrow);
      expect(el.value).toBe(value);
      expect(document.activeElement).toBe(radios[target]);
    }
  });

  it('arrows from the last radio, disabled, wrap to the first', () => {
    const { el, radios } = mount({ value: 'b' });
    radios[2]!.setAttribute('disabled', '');
    radios[2]!.focus();
    key(radios[2]!, 'ArrowDown');
    expect(el.value).toBe('a');
  });

  it('arrows do nothing when every radio is disabled', () => {
    const { changes, radios } = mount();
    for (const radio of radios) radio.setAttribute('disabled', '');
    radios[1]!.focus();
    key(radios[1]!, 'ArrowDown');
    expect(document.activeElement).toBe(radios[1]);
    expect(changes).toEqual([]);
  });
});

describe('RadioGroup — Space selects the focused radio', () => {
  it('Space commits the currently-focused radio as selected and emits change', () => {
    const { radios, el, changes } = mount();
    radios[1]!.focus();
    key(radios[1]!, ' ');
    expect(el.value).toBe('b');
    expect(changes).toEqual([{ value: 'b' }]);
  });

  it('Space on a disabled radio does not select it', () => {
    const { radios, el } = mount({
      options: [
        { label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    key(radios[1]!, ' ');
    expect(el.value).toBe('');
  });
});

// A radio's state is not settable from outside the element. The checked state lives in
// `internals.states`, which is reachable only from inside the element, so every write below is
// inert. Were the state mirrored on an attribute such as `data-checked`, each of these writes would
// change what the consumer's stylesheet matched and desynchronise the painted state from the real
// one.
//
// This suite shows the forged input does not reach the element's own record of its state
// (`hasCustomState`). That `:state()` matches what the element sets is asserted in
// `custom-states.test.ts`.
describe('RadioGroup — custom state is unforgeable from consumer code', () => {
  it('setting data-* state attributes from outside does not change the radio state', () => {
    const { radios } = mount({ value: 'a' });
    const unchecked = radios[1]!;
    expect(unchecked.hasCustomState('checked')).toBe(false);

    unchecked.setAttribute('data-checked', '');
    unchecked.setAttribute('data-disabled', '');
    unchecked.toggleAttribute('data-selected', true);

    expect(unchecked.hasCustomState('checked')).toBe(false);
    expect(unchecked.hasCustomState('disabled')).toBe(false);
    // The real state is untouched: the Root still reports the originally-selected radio.
    expect(radios[0]!.hasCustomState('checked')).toBe(true);
  });

  it('removing data-* state attributes cannot clear a state the element really holds', () => {
    const { radios } = mount({ value: 'a' });
    const checked = radios[0]!;
    expect(checked.hasCustomState('checked')).toBe(true);

    checked.removeAttribute('data-checked');
    checked.removeAttribute('aria-checked');

    expect(checked.hasCustomState('checked')).toBe(true);
  });

  it('state is not reachable through any DOM surface — no attribute, no property mirror', () => {
    const { radios } = mount({ value: 'a' });
    const radio = radios[1]!;
    expect(typeof radio.hasCustomState).toBe('function'); // reading is public, by design

    // The precise guarantee: nothing about this state is carried on a DOM channel a consumer can
    // write. No attribute mirrors it, and `getAttributeNames()` is the exhaustive check — a `data-*`
    // mirror of the state fails here.
    const checked = radios[0]!;
    expect(checked.hasCustomState('checked')).toBe(true);
    expect(checked.getAttributeNames()).not.toContain('data-checked');
    expect(checked.getAttributeNames()).not.toContain('data-state');
    expect(checked.getAttributeNames().filter((n) => n.startsWith('data-'))).toEqual([
      'data-aria-defaults', // which `role` and `aria-*` values the element wrote, for copies
      'data-radio', // a structural marker, not state — it is present on every radio, always
    ]);

    // What this does not claim: `customStates` is `protected`, which TypeScript enforces at compile
    // time only — the getter is a real prototype member, so untyped JS can still reach the writer.
    // `ariaDefaults` is protected the same way and hands out the raw `ElementInternals`. The claim
    // checked above is narrower: the state is not on a DOM channel, so writing an attribute cannot
    // forge it.
    expect(Object.hasOwn(radio, 'data-checked')).toBe(false);
  });
});

describe('RadioGroup — pointer selection', () => {
  it('clicking a radio selects it and emits change', () => {
    const { radios, el, changes } = mount();
    radios[2]!.click();
    expect(el.value).toBe('c');
    expect(changes).toEqual([{ value: 'c' }]);
    expect(radios[2]!.hasCustomState('checked')).toBe(true);
  });

  it('clicking a disabled radio does nothing', () => {
    const { radios, el } = mount({
      options: [
        { label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    radios[1]!.click();
    expect(el.value).toBe('');
  });
});

describe('RadioGroup — form association', () => {
  it('contributes the selected value as the form value', () => {
    const { el } = mount({ name: 'plan', value: 'a' });
    expect(el.formValue).toBe('a');
    const radios = Array.from(el.querySelectorAll<CompoundHostElement>('[role="radio"]'));
    radios[1]!.click();
    expect(el.formValue).toBe('b');
  });

  it('the form value is null until a selection is made', () => {
    const { el } = mount({ name: 'plan' });
    expect(el.formValue).toBeNull();
  });
});

describe('RadioGroup — group disabled', () => {
  it('a disabled group ignores arrow keys and click on its radios', () => {
    const { radios, el } = mount({ disabled: true });
    radios[0]!.focus();
    key(radios[0]!, 'ArrowDown');
    expect(el.value).toBe('');
    radios[0]!.click();
    expect(el.value).toBe('');
  });
});

// Every radio must expose `aria-disabled` (own or group), not just `:state(disabled)`: axe-core
// (and every AT) reads the ARIA attribute, and cannot read a custom state at all.
describe('RadioGroup — aria-disabled', () => {
  it('an own-disabled radio carries aria-disabled="true"; its enabled siblings carry "false"', () => {
    const { radios } = mount({
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { label: 'Beta', value: 'b' },
      ],
    });
    expect(radios[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(radios[1]!.getAttribute('aria-disabled')).toBe('false');
  });

  it('a disabled group propagates aria-disabled="true" to every radio, even ones with no own `disabled`', () => {
    const { radios } = mount({ disabled: true });
    for (const radio of radios) {
      expect(radio.getAttribute('aria-disabled')).toBe('true');
    }
  });

  it('re-enabling the GROUP (removing its `disabled`) clears aria-disabled back to "false" on items with no own `disabled`', () => {
    // Root-disabled precedence: re-enabling the group clears aria-disabled on parts without their
    // own `disabled`. Live mutation of a part's own `disabled` is covered in the "a part's own
    // `disabled` attribute is reactive" block below.
    const { radios, el } = mount({ disabled: true });
    for (const radio of radios) expect(radio.getAttribute('aria-disabled')).toBe('true');
    el.removeAttribute('disabled');
    for (const radio of radios) expect(radio.getAttribute('aria-disabled')).toBe('false');
  });

  it('rejects pointer activation on an aria-disabled radio', () => {
    const { radios, el } = mount({
      options: [
        { label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    expect(radios[1]!.getAttribute('aria-disabled')).toBe('true');
    radios[1]!.click();
    expect(el.value).toBe('');
  });

  it('rejects keyboard activation (Space) on an aria-disabled radio', () => {
    const { radios, el } = mount({
      options: [
        { label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    key(radios[1]!, ' ');
    expect(el.value).toBe('');
  });
});

describe('RadioGroup — isolation', () => {
  it('two independent groups do not share selection state', () => {
    const first = mount();
    const second = mount();
    first.radios[0]!.click();
    expect(first.el.value).toBe('a');
    expect(second.el.value).toBe('');
  });
});

describe("RadioGroup — a part's own `disabled` attribute is reactive", () => {
  const state = (
    radio: CompoundHostElement
  ): { aria: string | null; disabled: boolean; tab: number } => ({
    aria: radio.getAttribute('aria-disabled'),
    disabled: radio.hasCustomState('disabled'),
    tab: radio.tabIndex,
  });
  const tabStops = (radios: readonly CompoundHostElement[]): number =>
    radios.filter((radio) => radio.tabIndex === 0).length;

  /** The elements a real Tab key would visit, in order: `tabindex >= 0` (or natively focusable) in DOM
   * order — jsdom has no sequential-focus navigation, so this mirrors the browser's rule. */
  const tabOrder = (): HTMLElement[] =>
    Array.from(document.body.querySelectorAll<HTMLElement>('button, [tabindex]')).filter(
      (node) => node.tabIndex >= 0
    );

  it('removing `disabled` from every radio re-enables ARIA, custom state and tabindex without a root change', () => {
    const { radios } = mount({
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    for (const radio of radios) {
      expect(state(radio)).toEqual({ aria: 'true', disabled: true, tab: -1 });
    }
    for (const radio of radios) radio.removeAttribute('disabled');
    for (const radio of radios) expect(radio.getAttribute('aria-disabled')).toBe('false');
    for (const radio of radios) expect(radio.hasCustomState('disabled')).toBe(false);
  });

  it('adding `disabled` to an enabled radio exposes it as disabled immediately', () => {
    const { radios } = mount();
    expect(state(radios[1]!)).toEqual({ aria: 'false', disabled: false, tab: -1 });
    radios[1]!.setAttribute('disabled', '');
    expect(state(radios[1]!)).toEqual({ aria: 'true', disabled: true, tab: -1 });
  });

  it('all-disabled → enabled yields exactly one tab stop (the first radio)', () => {
    const { radios } = mount({
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
        { disabled: true, label: 'Gamma', value: 'c' },
      ],
    });
    expect(tabStops(radios)).toBe(0);
    for (const radio of radios) radio.removeAttribute('disabled');
    expect(tabStops(radios)).toBe(1);
    expect(radios[0]!.tabIndex).toBe(0);
  });

  it('enabling one radio of an all-disabled group makes it the sole tab stop', () => {
    const { radios } = mount({
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    radios[1]!.removeAttribute('disabled');
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0]);
  });

  it('disabling the tab-stop radio moves the stop to the next enabled radio', () => {
    const { radios } = mount();
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
    radios[0]!.setAttribute('disabled', '');
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0, -1]);
    radios[0]!.removeAttribute('disabled');
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
  });

  it('disabling the SELECTED radio hands the tab stop to an enabled radio', () => {
    const { radios } = mount({ value: 'b' });
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0, -1]);
    radios[1]!.setAttribute('disabled', '');
    expect(tabStops(radios)).toBe(1);
    expect(radios[0]!.tabIndex).toBe(0);
  });

  it('a newly disabled radio is skipped by arrow-key navigation', () => {
    const { radios, el } = mount();
    radios[1]!.setAttribute('disabled', '');
    radios[0]!.focus();
    key(radios[0]!, 'ArrowDown');
    expect(el.value).toBe('c');
  });

  it('Tab from a preceding button enters a radio group whose radios were all enabled later', () => {
    const before = document.createElement('button');
    document.body.append(before);
    const { radios } = mount({
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    // Disabled group: Tab skips it entirely.
    expect(tabOrder()).toEqual([before]);
    for (const radio of radios) radio.removeAttribute('disabled');
    const order = tabOrder();
    expect(order).toEqual([before, radios[0]]);
    // The Tab press lands on the radio: focus it as the browser would and confirm it is focused.
    radios[0]!.focus();
    expect(document.activeElement).toBe(radios[0]);
  });

  it('a radio disabled after enabling cannot activate or emit change; root-disabled still wins', () => {
    const { radios, el, changes } = mount();
    radios[1]!.setAttribute('disabled', '');
    radios[1]!.click();
    key(radios[1]!, ' ');
    expect(el.value).toBe('');
    expect(changes).toEqual([]);
    // Root-disabled precedence: an enabled part stays aria-disabled while the root is disabled.
    el.setAttribute('disabled', '');
    radios[2]!.removeAttribute('disabled');
    expect(radios[2]!.getAttribute('aria-disabled')).toBe('true');
    radios[2]!.click();
    expect(changes).toEqual([]);
    el.removeAttribute('disabled');
    expect(radios[2]!.getAttribute('aria-disabled')).toBe('false');
    expect(radios[1]!.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('RadioGroup — native form lifecycle', () => {
  // jsdom never invokes the form-associated callbacks, so these tests call exactly the callbacks a
  // browser invokes: `formResetCallback()` after `form.reset()` and `formDisabledCallback(bool)` as an
  // ancestor `<fieldset disabled>` toggles.
  type FormValueSink = { setFormValue?: (value: string | null) => void };
  const recordFormValue = (el: RadioGroupElement): Array<string | null> => {
    const submitted: Array<string | null> = [];
    // jsdom's `ElementInternals` has no `setFormValue`; a recording stub observes what would be submitted.
    // `ariaDefaults` is protected API; the stub reaches it through a structural cast.
    (
      el as unknown as { ariaDefaults: { internals: FormValueSink } }
    ).ariaDefaults.internals.setFormValue = (value) => void submitted.push(value);
    return submitted;
  };
  const mountRecorded = (options: MountOptions): Mounted & { submitted: Array<string | null> } => {
    const el = document.createElement('sb-radio-group') as RadioGroupElement;
    const submitted = recordFormValue(el);
    if (options.value !== undefined) el.setAttribute('value', options.value);
    if (options.name !== undefined) el.setAttribute('name', options.name);
    if (options.disabled) el.setAttribute('disabled', '');
    for (const option of DEFAULT_OPTIONS) {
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
    const radios = Array.from(el.querySelectorAll<CompoundHostElement>('[role="radio"]'));
    return { changes, el, radios, submitted };
  };
  const checked = (radios: readonly CompoundHostElement[]): Array<string | null> =>
    radios.map((radio) => radio.getAttribute('aria-checked'));

  it('form reset restores the authored default in DOM/ARIA, root value and submission, with no change event', () => {
    const { changes, el, radios, submitted } = mountRecorded({ name: 'choice', value: 'a' });
    radios[1]!.click();
    expect(el.value).toBe('b');
    expect(submitted.at(-1)).toBe('b');

    el.formResetCallback();

    expect(el.value).toBe('a');
    expect(el.formValue).toBe('a');
    expect(submitted.at(-1)).toBe('a');
    expect(checked(radios)).toEqual(['true', 'false', 'false']);
    expect(radios.map((radio) => radio.hasCustomState('checked'))).toEqual([true, false, false]);
    expect(radios.map((radio) => radio.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    expect(changes).toEqual([{ value: 'b' }]);
  });

  it('form reset restores an EMPTY default (nothing checked, nothing submitted)', () => {
    const { el, radios, submitted } = mountRecorded({ name: 'choice' });
    radios[1]!.click();
    expect(submitted.at(-1)).toBe('b');

    el.formResetCallback();

    expect(el.value).toBe('');
    expect(el.formValue).toBeNull();
    expect(submitted.at(-1)).toBeNull();
    expect(checked(radios)).toEqual(['false', 'false', 'false']);
  });

  it('resets to the authored `value` attribute, not to a programmatic assignment', () => {
    const { el, radios } = mountRecorded({ name: 'choice', value: 'a' });
    el.value = 'c';
    radios[1]!.click();

    el.formResetCallback();
    expect(el.value).toBe('a');

    // A changed authored attribute IS the new default.
    el.setAttribute('value', 'c');
    radios[1]!.click();
    el.formResetCallback();
    expect(el.value).toBe('c');
    expect(checked(radios)).toEqual(['false', 'false', 'true']);
  });

  it('a form-disabled group (ancestor fieldset) refuses pointer, Space and arrow changes and is exposed as disabled', () => {
    const { changes, el, radios } = mountRecorded({ name: 'choice', value: 'a' });
    setFieldsetDisabled(el, true);

    radios[1]!.click();
    key(radios[0]!, ' ');
    key(radios[0]!, 'ArrowDown');
    key(radios[0]!, 'ArrowRight');

    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
    expect(radios.map((radio) => radio.getAttribute('aria-disabled'))).toEqual([
      'true',
      'true',
      'true',
    ]);
    expect(radios.map((radio) => radio.getAttribute('tabindex'))).toEqual(['-1', '-1', '-1']);
    expect(radios.every((radio) => radio.hasCustomState('disabled'))).toBe(true);
  });

  it('enabling the fieldset restores pointer and keyboard operation with one tab stop', () => {
    const { changes, el, radios } = mountRecorded({ name: 'choice', value: 'a' });
    setFieldsetDisabled(el, true);
    setFieldsetDisabled(el, false);

    expect(radios.map((radio) => radio.getAttribute('aria-disabled'))).toEqual([
      'false',
      'false',
      'false',
    ]);
    expect(radios.filter((radio) => radio.getAttribute('tabindex') === '0')).toHaveLength(1);
    radios[1]!.click();
    key(radios[1]!, 'ArrowDown');
    expect(el.value).toBe('c');
    expect(changes).toEqual([{ value: 'b' }, { value: 'c' }]);
  });

  it('enabling the fieldset never overrides an explicit root `disabled` attribute', () => {
    const { changes, el, radios } = mountRecorded({ disabled: true, value: 'a' });
    setFieldsetDisabled(el, true);
    setFieldsetDisabled(el, false);

    radios[1]!.click();
    key(radios[0]!, 'ArrowDown');

    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
    expect(radios.every((radio) => radio.getAttribute('aria-disabled') === 'true')).toBe(true);

    el.removeAttribute('disabled');
    radios[1]!.click();
    expect(el.value).toBe('b');
  });
});

describe('RadioGroup — only an enabled radio’s value is submitted', () => {
  it('disabling the checked radio withdraws the value only from the form, until re-enabled', () => {
    const { changes, el, radios } = mount();
    radios[1]!.click();

    radios[1]!.setAttribute('disabled', '');
    expect(el.formValue).toBeNull();
    expect(el.value).toBe('b');
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');

    radios[1]!.removeAttribute('disabled');
    expect(el.formValue).toBe('b');
    expect(changes).toEqual([{ value: 'b' }]);
  });

  it('removing the checked radio withdraws the value only from the form, until it returns', () => {
    const { changes, el, radios } = mount({ value: 'b' });

    radios[1]!.remove();
    expect(el.formValue).toBeNull();
    expect(el.value).toBe('b');

    el.append(radios[1]!);
    expect(el.formValue).toBe('b');
    expect(changes).toEqual([]);
  });

  it('keeps the unsubmitted value as the state the browser restores', () => {
    const el = document.createElement('sb-radio-group') as RadioGroupElement;
    const calls: unknown[][] = [];
    (
      el as unknown as { ariaDefaults: { internals: { setFormValue: unknown } } }
    ).ariaDefaults.internals.setFormValue = (...args: unknown[]) => void calls.push(args);
    document.body.append(el);

    el.value = 'later';

    expect(calls.at(-1)).toEqual([null, 'sb-radio-group \u001flater']);
  });
});

describe('RadioGroup — a radio `value` change re-syncs state', () => {
  it('changing the selected radio value attribute un-checks it', () => {
    const { radios } = mount({ value: 'b' });
    expect(radios[1]!.getAttribute('aria-checked')).toBe('true');
    radios[1]!.setAttribute('value', 'z');
    expect(radios[1]!.getAttribute('aria-checked')).toBe('false');
  });

  it('changing an unselected radio value to the selected one checks it', () => {
    const { radios } = mount({ value: 'b' });
    radios[0]!.setAttribute('value', 'b');
    expect(radios[0]!.getAttribute('aria-checked')).toBe('true');
  });
});

const press = (target: HTMLElement, k: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
  target.dispatchEvent(event);
  return event;
};

const NESTED_KEYS = [
  ' ',
  'Enter',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
];

describe('RadioGroup — keys from nested controls', () => {
  it('keys from a nested text input are left alone (not default-prevented, selection and focus unchanged)', () => {
    const { el, changes } = mount({ value: 'a' });
    const input = document.createElement('input');
    el.append(input);
    input.focus();
    for (const k of NESTED_KEYS) expect(press(input, k).defaultPrevented, k).toBe(false);
    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
    expect(document.activeElement).toBe(input);
  });

  it.each(['textarea', 'select', 'div'])('keys from a nested %s are left alone', (tag) => {
    const { el, changes } = mount({ value: 'a' });
    const nested = document.createElement(tag);
    if (tag === 'div') nested.setAttribute('contenteditable', 'true');
    nested.setAttribute('tabindex', '0');
    el.append(nested);
    nested.focus();
    for (const k of NESTED_KEYS) expect(press(nested, k).defaultPrevented, k).toBe(false);
    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
    expect(document.activeElement).toBe(nested);
  });

  it('Space on a nested button outside any radio is not cancelled', () => {
    const { el } = mount({ value: 'a' });
    const button = document.createElement('button');
    el.append(button);
    expect(press(button, ' ').defaultPrevented).toBe(false);
    expect(el.value).toBe('a');
  });

  it('a key whose target is a descendant inside a radio still resolves to that radio', () => {
    const { el, radios } = mount({ value: 'a' });
    const label = document.createElement('span');
    radios[0]!.append(label);
    const arrow = press(label, 'ArrowDown');
    expect(arrow.defaultPrevented).toBe(true);
    expect(el.value).toBe('b');
    expect(document.activeElement).toBe(radios[1]);
    const inner = document.createElement('span');
    radios[2]!.append(inner);
    expect(press(inner, ' ').defaultPrevented).toBe(true);
    expect(el.value).toBe('c');
  });

  it('arrows from a radio still skip disabled radios and honor dir=rtl', () => {
    const { el, radios } = mount({
      value: 'a',
      options: [
        { label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
        { label: 'Gamma', value: 'c' },
      ],
    });
    el.setAttribute('dir', 'rtl');
    radios[0]!.focus();
    expect(press(radios[0]!, 'ArrowLeft').defaultPrevented).toBe(true);
    expect(el.value).toBe('c');
    press(radios[2]!, 'ArrowRight');
    expect(el.value).toBe('a');
  });
});

/** A minimal form-associated custom element: the platform's marker is the static `formAssociated`. */
class NestedFormControl extends HTMLElement {
  public static readonly formAssociated = true;
}
customElements.define('zz-radio-nested-form-control', NestedFormControl);

const EDITABLE_KINDS = ['input', 'textarea', 'select', 'contenteditable', 'form-associated'];

/** A focusable editable control of `kind`. */
function editableControl(kind: string): HTMLElement {
  if (kind === 'contenteditable') {
    const region = document.createElement('div');
    region.setAttribute('contenteditable', 'true');
    region.tabIndex = 0;
    return region;
  }
  if (kind === 'form-associated') {
    const control = document.createElement('zz-radio-nested-form-control');
    control.tabIndex = 0;
    return control;
  }
  return document.createElement(kind);
}

describe('RadioGroup — editable controls nested inside a radio', () => {
  it.each(EDITABLE_KINDS)(
    'keys from a %s inside a radio are left to it (not default-prevented, selection and focus unchanged)',
    (kind) => {
      const { el, changes, radios } = mount({ value: 'a' });
      const control = editableControl(kind);
      radios[1]!.append(control);
      control.focus();
      for (const k of NESTED_KEYS) expect(press(control, k).defaultPrevented, k).toBe(false);
      expect(el.value).toBe('a');
      expect(changes).toEqual([]);
      expect(document.activeElement).toBe(control);
    }
  );

  it.each(EDITABLE_KINDS)(
    'a click on a %s inside a radio neither selects the radio nor takes focus from the control',
    (kind) => {
      const { el, changes, radios } = mount({ value: 'a' });
      const control = editableControl(kind);
      radios[1]!.append(control);
      control.focus();
      control.click();
      expect(el.value).toBe('a');
      expect(changes).toEqual([]);
      expect(document.activeElement).toBe(control);
    }
  );

  it('a key or click on a node inside the nested control is left to the control too', () => {
    const { el, changes, radios } = mount({ value: 'a' });
    const region = editableControl('contenteditable');
    const word = document.createElement('b');
    region.append(word);
    radios[1]!.append(region);
    region.focus();
    expect(press(word, ' ').defaultPrevented).toBe(false);
    expect(press(word, 'ArrowDown').defaultPrevented).toBe(false);
    word.click();
    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
  });

  it('a click elsewhere in a radio that holds a control still selects that radio', () => {
    const { el, radios } = mount({ value: 'a' });
    radios[1]!.append(editableControl('input'));
    const label = document.createElement('span');
    radios[1]!.append(label);
    label.click();
    expect(el.value).toBe('b');
    expect(document.activeElement).toBe(radios[1]);
  });
});
