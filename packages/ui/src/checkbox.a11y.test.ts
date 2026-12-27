import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CheckboxElement, type CheckboxConfiguration } from './checkbox.js';

beforeAll(() => {
  if (!customElements.get('sb-checkbox')) {
    customElements.define('sb-checkbox', CheckboxElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

interface Mounted {
  control: HTMLElement;
  el: CheckboxElement;
  onChange: ReturnType<typeof vi.fn>;
}

function mount(
  overrides: Partial<CheckboxConfiguration> = {},
  parent: HTMLElement = document.body
): Mounted {
  const el = document.createElement('sb-checkbox') as CheckboxElement;
  parent.append(el);
  const onChange = vi.fn();
  el.configuration = { checked: false, label: 'Subscribe', onChange, ...overrides };
  const control = el.querySelector<HTMLElement>('[role="checkbox"]');
  if (!control) throw new Error('checkbox control not rendered');
  return { control, el, onChange };
}

const key = (target: HTMLElement, k: string, opts: Partial<KeyboardEventInit> = {}): void =>
  void target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...opts })
  );

describe('CheckboxElement a11y', () => {
  it('renders role=checkbox with aria-checked/data-state reflecting the initial unchecked state', () => {
    const { control } = mount({ checked: false });
    expect(control).toHaveAttribute('role', 'checkbox');
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'unchecked');
  });

  it('renders aria-checked=true/data-state=checked when initially checked', () => {
    const { control } = mount({ checked: true });
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'checked');
  });

  it('renders aria-checked=mixed/data-state=indeterminate when indeterminate', () => {
    const { control } = mount({ checked: false, indeterminate: true });
    expect(control).toHaveAttribute('aria-checked', 'mixed');
    expect(control).toHaveAttribute('data-state', 'indeterminate');
  });

  it('indeterminate takes precedence over checked=true for state/aria (visual state, not a value change)', () => {
    const { control } = mount({ checked: true, indeterminate: true });
    expect(control).toHaveAttribute('aria-checked', 'mixed');
    expect(control).toHaveAttribute('data-state', 'indeterminate');
  });

  it('toggles on Space keydown, firing onChange with the new boolean', () => {
    const { control, onChange } = mount({ checked: false });
    key(control, ' ');
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'checked');

    key(control, ' ');
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'unchecked');
  });

  it('does NOT toggle on Enter keydown (Space only, like a native checkbox and unlike Switch)', () => {
    const { control, onChange } = mount({ checked: false });
    key(control, 'Enter');
    expect(onChange).not.toHaveBeenCalled();
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'unchecked');
  });

  it('Enter keydown has its default prevented so the native click activation cannot toggle', () => {
    const { control, onChange } = mount({ checked: false });
    const down = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' });
    control.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    // What a browser does after an unprevented Enter keydown on a button.
    if (!down.defaultPrevented) control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onChange).not.toHaveBeenCalled();
    expect(control).toHaveAttribute('aria-checked', 'false');
  });

  it('Space keydown keeps its default prevented and toggles exactly once', () => {
    const { control, onChange } = mount({ checked: false });
    const down = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: ' ' });
    control.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('a repeated keydown does not toggle again', () => {
    for (const layout of ['inline', 'card'] as const) {
      const { control, onChange } = mount({ checked: false, layout });
      const first = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: ' ' });
      control.dispatchEvent(first);
      expect(first.defaultPrevented).toBe(true);
      expect(onChange).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 4; i++) {
        const again = new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: ' ',
          repeat: true,
        });
        control.dispatchEvent(again);
        // Cancelled too, so the browser does not activate the inner button on the repeat.
        expect(again.defaultPrevented).toBe(true);
      }
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(control).toHaveAttribute('aria-checked', 'true');
      // A fresh, non-repeat press toggles again.
      key(control, ' ');
      expect(onChange).toHaveBeenCalledTimes(2);
    }
  });

  it('a repeated Enter does not submit the form again', () => {
    const form = document.createElement('form');
    document.body.append(form);
    const requestSubmit = vi.spyOn(form, 'requestSubmit').mockImplementation(() => undefined);
    const { control, onChange } = mount({ checked: false }, form);
    key(control, 'Enter');
    expect(requestSubmit).toHaveBeenCalledTimes(1);
    const again = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      repeat: true,
    });
    control.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(true);
    expect(requestSubmit).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a repeated unrelated key is not default-prevented', () => {
    const { control } = mount({ checked: false });
    for (const k of ['Tab', 'ArrowDown', 'a']) {
      const down = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: k,
        repeat: true,
      });
      control.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(false);
    }
  });

  it('a programmatic click and a detail-0 virtual click still toggle', () => {
    const { control, onChange } = mount({ checked: false });
    control.click();
    expect(onChange).toHaveBeenLastCalledWith(true);
    control.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  describe('Enter submits the associated form', () => {
    const mountInForm = (
      overrides: Partial<CheckboxConfiguration> = {}
    ): Mounted & { form: HTMLFormElement } => {
      const form = document.createElement('form');
      document.body.append(form);
      return { ...mount(overrides, form), form };
    };

    it('requests a submit once, with a modifier too, and does not toggle', () => {
      const { control, form, onChange } = mountInForm();
      const submit = vi.fn((e: Event) => e.preventDefault());
      form.addEventListener('submit', submit);
      key(control, 'Enter');
      expect(submit).toHaveBeenCalledTimes(1);
      key(control, 'Enter', { shiftKey: true });
      expect(submit).toHaveBeenCalledTimes(2);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('runs validation like a native submit: an invalid form does not fire submit', () => {
      const { control, form } = mountInForm();
      const required = document.createElement('input');
      required.required = true;
      form.append(required);
      const submit = vi.fn((e: Event) => e.preventDefault());
      form.addEventListener('submit', submit);
      key(control, 'Enter');
      expect(submit).not.toHaveBeenCalled();
    });

    it('does nothing when disabled', () => {
      const { control, form, onChange } = mountInForm({ disabled: true });
      const submit = vi.fn((e: Event) => e.preventDefault());
      form.addEventListener('submit', submit);
      key(control, 'Enter');
      expect(submit).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
    });

    it('neither submits nor toggles during IME composition', () => {
      const { control, form, onChange } = mountInForm();
      const submit = vi.fn((e: Event) => e.preventDefault());
      form.addEventListener('submit', submit);
      const down = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        isComposing: true,
        key: 'Enter',
      });
      control.dispatchEvent(down);
      expect(submit).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();
      expect(down.defaultPrevented).toBe(true);
    });

    it('is a harmless no-op without an associated form', () => {
      const { control, onChange } = mount();
      expect(() => key(control, 'Enter')).not.toThrow();
      expect(onChange).not.toHaveBeenCalled();
    });

    it('does not throw when the form is detached', () => {
      const { control, form } = mountInForm();
      form.remove();
      expect(() => key(control, 'Enter')).not.toThrow();
    });
  });

  it('activating an indeterminate checkbox transitions to checked=true and clears indeterminate', () => {
    const { control, el, onChange } = mount({ checked: false, indeterminate: true });
    key(control, ' ');
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'checked');
    expect(el.serializedFormValue).toBe('on');

    // A second activation behaves as a normal checked->unchecked flip (indeterminate is gone).
    key(control, ' ');
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'unchecked');
  });

  it('toggles on click, firing onChange with the new boolean', () => {
    const { control, onChange } = mount({ checked: false });
    control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(control).toHaveAttribute('aria-checked', 'true');
  });

  it('blocks keyboard and click toggling when disabled, and reflects it natively + via data-disabled', () => {
    const { control, onChange } = mount({ checked: false, disabled: true });
    expect(control).toHaveAttribute('data-disabled');
    expect((control as HTMLButtonElement).disabled).toBe(true);

    key(control, ' ');
    key(control, 'Enter');
    control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onChange).not.toHaveBeenCalled();
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'unchecked');
  });

  it('exposes a visible focus ring via focus-visible: utilities', () => {
    const { control } = mount();
    expect(control.className).toContain('focus-visible:ring');
    expect(control.className).toContain('ring-focus-ring');
  });

  it('renders a self-owned label associated to the checkbox id via for + aria-labelledby', () => {
    const { control, el } = mount({ label: 'Subscribe' });
    const label = el.querySelector('label');
    expect(label).not.toBeNull();
    expect(label?.textContent?.trim()).toBe('Subscribe');
    expect(label?.getAttribute('for')).toBe(control.id);
    expect(label?.id).not.toBe('');
    expect(control).toHaveAttribute('aria-labelledby', label!.id);
  });

  it('visually hides the label (sr-only) when hideLabel is set, while keeping the association', () => {
    const { control, el } = mount({ hideLabel: true, label: 'Subscribe' });
    const label = el.querySelector('label');
    expect(label?.className).toContain('sr-only');
    expect(control).toHaveAttribute('aria-labelledby', label!.id);
  });

  describe('form association', () => {
    it('contributes the default "on" value when checked, and null when unchecked', () => {
      const form = document.createElement('form');
      document.body.append(form);
      const { el } = mount({ checked: false, name: 'subscribe' }, form);
      // jsdom's `attachInternals()` does not implement `setFormValue`/`setValidity`/`reportValidity`
      // (see form-associated-element.ts's `FallbackFormInternalsPort`), so assert on the base-exposed
      // `serializedFormValue` rather than a real `FormData` (switch.a11y.test.ts has the same note).
      expect(el.serializedFormValue).toBeNull();
      expect(new FormData(form).get('subscribe')).toBeNull();

      const control = el.querySelector<HTMLElement>('[role="checkbox"]');
      if (!control) throw new Error('checkbox control not rendered');
      control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(el.serializedFormValue).toBe('on');
    });

    it('contributes a caller-supplied value instead of the "on" default', () => {
      const { el } = mount({ checked: true, name: 'subscribe', value: 'yes' });
      expect(el.serializedFormValue).toBe('yes');
    });

    it('starting indeterminate+unchecked contributes null until activated, then "on"', () => {
      const { control, el } = mount({ checked: false, indeterminate: true, name: 'subscribe' });
      expect(el.serializedFormValue).toBeNull();
      key(control, ' ');
      expect(el.serializedFormValue).toBe('on');
    });

    it('honors formResetCallback (base-provided): resets the draft back to the initial checked+indeterminate state', () => {
      const { control, el } = mount({ checked: false, indeterminate: true });
      key(control, ' ');
      expect(control).toHaveAttribute('data-state', 'checked');
      expect(el.serializedFormValue).toBe('on');

      el.formResetCallback();
      expect(control).toHaveAttribute('data-state', 'indeterminate');
      expect(control).toHaveAttribute('aria-checked', 'mixed');
      expect(el.serializedFormValue).toBeNull();
    });

    it('blocks toggling in a disabled fieldset', () => {
      const fieldset = document.createElement('fieldset');
      document.body.append(fieldset);
      const { control, onChange } = mount({ checked: false }, fieldset);
      fieldset.disabled = true;
      expect(control).toHaveAttribute('data-disabled');
      key(control, ' ');
      expect(onChange).not.toHaveBeenCalled();

      fieldset.disabled = false;
      key(control, ' ');
      expect(onChange).toHaveBeenLastCalledWith(true);
    });
  });
});

// Card-styled selectable layout. These assert the layout's central constraint ("visual
// layout, not new interaction behavior") as concretely as a jsdom unit suite can: full class-string
// equality (not `.toContain`), exact child structure, and cross-layout attribute equality for the
// same logical state. A full `outerHTML` snapshot would be flaky here: lit-html's dev-mode comment
// markers embed a per-process random template id (`<!--?lit$<random>$-->`), so a literal string
// comparison of rendered markup is not reproducible across runs.
const BOX_BASE_CLASS =
  'relative inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-control border p-0 transition-colors duration-fast ease-standard focus:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50 data-[state=unchecked]:border-border-control data-[state=unchecked]:bg-surface data-[state=checked]:border-transparent data-[state=checked]:bg-[color:var(--accent-strong)] data-[state=indeterminate]:border-transparent data-[state=indeterminate]:bg-[color:var(--accent-strong)] data-[invalid]:data-[state=unchecked]:border-2 data-[invalid]:data-[state=unchecked]:border-destructive forced-colors:data-[invalid]:data-[state=unchecked]:border-dashed';

describe('CheckboxElement — inline layout markup', () => {
  it('omitting `layout` and passing `layout: "inline"` render identical markup', () => {
    // Normalize the per-instance auto id (`sb-checkbox-<seq>`, a package-wide monotonic counter):
    // the only expected difference between two separately mounted instances.
    const normalize = (html: string): string =>
      html.replaceAll(/sb-checkbox-\d+/g, 'sb-checkbox-N');
    const { el: elOmitted } = mount({ checked: true, label: 'Subscribe' });
    const { el: elDefault } = mount({ checked: true, label: 'Subscribe', layout: 'inline' });
    expect(normalize(elOmitted.innerHTML)).toBe(normalize(elDefault.innerHTML));
  });

  it('the button class is EXACTLY the base box class string (full equality, not .toContain)', () => {
    const { control } = mount({ checked: false });
    expect(control.className).toBe(BOX_BASE_CLASS);
  });

  it('renders exactly two children — <label> then <button> as SIBLINGS, no wrapper introduced', () => {
    const { el } = mount({ checked: false, label: 'Subscribe' });
    expect(el.children).toHaveLength(2);
    expect(el.children[0]?.tagName).toBe('LABEL');
    expect(el.children[1]?.tagName).toBe('BUTTON');
  });

  it('`config.class` merges onto the button (the override contract)', () => {
    const { control } = mount({ checked: false, class: 'ring-4' });
    expect(control.className).toContain('ring-4');
    expect(control.className).toContain('h-5 w-5'.split(' ')[0]!); // the boxBase-derived box survives
  });
});

describe('CheckboxElement — card layout', () => {
  it('nests the button INSIDE the label (wrap-the-control), unlike the inline layout’s siblings', () => {
    const { el } = mount({ checked: false, label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    const button = el.querySelector('[role="checkbox"]');
    expect(label).not.toBeNull();
    expect(button).not.toBeNull();
    expect(label?.contains(button)).toBe(true);
  });

  it('role/aria-checked/data-state are IDENTICAL to the inline layout for the same logical state — the AC’s central constraint', () => {
    const { control: defaultControl } = mount({ checked: true, indeterminate: true });
    const { control: cardControl } = mount({ checked: true, indeterminate: true, layout: 'card' });
    expect(cardControl.getAttribute('role')).toBe(defaultControl.getAttribute('role'));
    expect(cardControl.getAttribute('aria-checked')).toBe(
      defaultControl.getAttribute('aria-checked')
    );
    expect(cardControl.getAttribute('data-state')).toBe(defaultControl.getAttribute('data-state'));
  });

  it('there is exactly ONE focusable/interactive element — the button — no second focusable control introduced', () => {
    const { el } = mount({ checked: false, label: 'Subscribe', layout: 'card' });
    const focusable = el.querySelectorAll('button, [tabindex], input, select, textarea, a[href]');
    expect(focusable).toHaveLength(1);
    expect(focusable[0]?.getAttribute('role')).toBe('checkbox');
  });

  it('clicking anywhere in the card (the label, NOT the button) activates the control — whole-card click target', () => {
    const { el, onChange } = mount({ checked: false, label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    if (!label) throw new Error('card label not rendered');
    label.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('the card carries a non-color forced-colors channel for BOTH checked and indeterminate', () => {
    const { el: checkedEl } = mount({ checked: true, layout: 'card' });
    const { el: mixedEl } = mount({ checked: false, indeterminate: true, layout: 'card' });
    const checkedLabel = checkedEl.querySelector('label');
    const mixedLabel = mixedEl.querySelector('label');
    expect(checkedLabel?.className).toContain('forced-colors:data-[state=checked]:border-2');
    expect(checkedLabel?.className).toContain(
      'forced-colors:data-[state=checked]:[border-color:Highlight]'
    );
    expect(mixedLabel?.className).toContain('forced-colors:data-[state=indeterminate]:border-2');
    expect(mixedLabel?.className).toContain(
      'forced-colors:data-[state=indeterminate]:[border-color:Highlight]'
    );
  });

  it('disabled uses a muted TEXT TOKEN on the label span, never opacity on the card container', () => {
    const { el } = mount({ checked: false, disabled: true, label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    const span = el.querySelector('span[data-disabled]');
    expect(label?.className).not.toContain('opacity-');
    expect(span?.className).toContain('data-[disabled]:text-text-muted');
    expect(span).toHaveAttribute('data-disabled');
  });

  it('renders no fixed height utility on the card', () => {
    const { el } = mount({ checked: false, label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    expect(label?.className).not.toMatch(/(^|\s)h-\d/);
    expect(label?.className).not.toMatch(/(^|\s)h-\[/);
  });

  it('`config.class` merges onto the CARD (the label), not the button, in card mode', () => {
    const { el } = mount({ checked: false, class: 'ring-4', layout: 'card' });
    const label = el.querySelector('label');
    const button = el.querySelector('[role="checkbox"]');
    expect(label?.className).toContain('ring-4');
    expect(button?.className).not.toContain('ring-4');
  });

  it('the card shows a focus-visible ring via has-[:focus-visible] (visible on the CARD, not just the tiny box)', () => {
    const { el } = mount({ checked: false, label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    expect(label?.className).toContain('has-[:focus-visible]:ring-focus');
  });
});

// A checkbox is a state-shaped primitive: `checked`/`indeterminate` in the configuration are the
// state a caller legitimately pushes, not a draft the user is mid-way through authoring. These
// assert `configurationIdentity()`'s override: re-setting `.configuration` on an already-configured
// element with different state must rebuild the draft (unlike a text input, where the shortcut
// exists to protect the typed value; see input.a11y.test.ts's counterpart suite).
describe('CheckboxElement — caller-pushed state', () => {
  it('re-setting .configuration with a different `checked` re-renders the new state', () => {
    const { control, el } = mount({ checked: false, label: 'Subscribe' });
    expect(control).toHaveAttribute('data-state', 'unchecked');

    el.configuration = { checked: true, label: 'Subscribe' };

    expect(control).toHaveAttribute('data-state', 'checked');
    expect(control).toHaveAttribute('aria-checked', 'true');
  });

  it('re-setting .configuration with a different `indeterminate` re-renders the mixed state', () => {
    const { control, el } = mount({ checked: false, label: 'Subscribe' });

    el.configuration = { checked: false, indeterminate: true, label: 'Subscribe' };

    expect(control).toHaveAttribute('data-state', 'indeterminate');
    expect(control).toHaveAttribute('aria-checked', 'mixed');
  });

  it('clears a pushed `indeterminate` back to a concrete boolean', () => {
    const { control, el } = mount({ checked: false, indeterminate: true, label: 'Subscribe' });
    expect(control).toHaveAttribute('data-state', 'indeterminate');

    el.configuration = { checked: true, indeterminate: false, label: 'Subscribe' };

    expect(control).toHaveAttribute('data-state', 'checked');
  });

  it('re-setting .configuration with a different `value` refreshes the submitted form value', () => {
    const { el } = mount({ checked: true, label: 'Subscribe', value: 'free' });
    expect(el.serializedFormValue).toBe('free');

    el.configuration = { checked: true, label: 'Subscribe', value: 'pro' };

    expect(el.serializedFormValue).toBe('pro');
  });

  it('a cosmetic-only change (label) updates in place', () => {
    const { control, el } = mount({ checked: true, label: 'Subscribe' });

    el.configuration = { checked: true, label: 'Subscribe to updates' };

    expect(el.querySelector('label')?.textContent?.trim()).toBe('Subscribe to updates');
    // The state it already had is untouched.
    expect(control).toHaveAttribute('data-state', 'checked');
  });
});
