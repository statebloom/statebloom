import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type CheckboxElement, checkbox, defineCheckbox } from './checkbox.js';
import { render } from '@statebloom/view';
import { renderInto } from './declared.test.support.js';
import { submittedBy } from './form.test.support.js';

beforeAll(() => defineCheckbox());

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
  options: Partial<CheckboxElement> = {},
  parent: HTMLElement = document.body
): Mounted {
  const el = Object.assign(document.createElement('sb-checkbox'), {
    label: 'Subscribe',
    ...options,
  });
  const onChange = vi.fn();
  el.addEventListener('change', () => onChange(el.checked));
  parent.append(el);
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
    const { control } = mount();
    expect(control).toHaveAttribute('role', 'checkbox');
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'unchecked');
  });

  it('renders aria-checked=true/data-state=checked when initially checked', () => {
    const { control } = mount({ defaultChecked: true });
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'checked');
  });

  it('renders aria-checked=mixed/data-state=indeterminate when indeterminate', () => {
    const { control } = mount({ indeterminate: true });
    expect(control).toHaveAttribute('aria-checked', 'mixed');
    expect(control).toHaveAttribute('data-state', 'indeterminate');
  });

  it('indeterminate takes precedence over checked=true for state/aria (visual state, not a value change)', () => {
    const { control } = mount({ defaultChecked: true, indeterminate: true });
    expect(control).toHaveAttribute('aria-checked', 'mixed');
    expect(control).toHaveAttribute('data-state', 'indeterminate');
  });

  it('toggles on Space keydown, firing onChange with the new boolean', async () => {
    const { control, onChange, el } = mount();
    key(control, ' ');
    await el.updateComplete;
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'checked');

    key(control, ' ');
    await el.updateComplete;
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'unchecked');
  });

  it('does NOT toggle on Enter keydown (Space only, like a native checkbox and unlike Switch)', async () => {
    const { control, onChange, el } = mount();
    key(control, 'Enter');
    await el.updateComplete;
    expect(onChange).not.toHaveBeenCalled();
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'unchecked');
  });

  it('Enter keydown has its default prevented so the native click activation cannot toggle', () => {
    const { control, onChange } = mount();
    const down = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' });
    control.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    // What a browser does after an unprevented Enter keydown on a button.
    if (!down.defaultPrevented) control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onChange).not.toHaveBeenCalled();
    expect(control).toHaveAttribute('aria-checked', 'false');
  });

  it('Space keydown keeps its default prevented and toggles exactly once', () => {
    const { control, onChange } = mount();
    const down = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: ' ' });
    control.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('a repeated keydown does not toggle again', async () => {
    for (const layout of ['inline', 'card'] as const) {
      const { control, el, onChange } = mount({ layout });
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
      await el.updateComplete;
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
    const { control, onChange } = mount({}, form);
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
    const { control } = mount();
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
    const { control, onChange } = mount();
    control.click();
    expect(onChange).toHaveBeenLastCalledWith(true);
    control.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  describe('Enter submits the associated form', () => {
    const mountInForm = (
      overrides: Partial<CheckboxElement> = {}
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

  it('activating an indeterminate checkbox transitions to checked=true and clears indeterminate', async () => {
    const { control, el, onChange } = mount({ indeterminate: true });
    key(control, ' ');
    await el.updateComplete;
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'checked');
    expect(submittedBy(el)).toBe('on');

    // A second activation behaves as a normal checked->unchecked flip (indeterminate is gone).
    key(control, ' ');
    await el.updateComplete;
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'unchecked');
  });

  it('toggles on click, firing onChange with the new boolean', async () => {
    const { control, onChange, el } = mount();
    control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await el.updateComplete;
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(control).toHaveAttribute('aria-checked', 'true');
  });

  it('blocks keyboard and click toggling when disabled, and reflects it natively + via data-disabled', async () => {
    const { control, onChange, el } = mount({ disabled: true });
    expect(control).toHaveAttribute('data-disabled');
    expect((control as HTMLButtonElement).disabled).toBe(true);

    key(control, ' ');
    key(control, 'Enter');
    await el.updateComplete;
    control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await el.updateComplete;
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
    expect(label?.className).toContain('sb:sr-only');
    expect(control).toHaveAttribute('aria-labelledby', label!.id);
  });

  describe('form association', () => {
    it('contributes the default "on" value when checked, and null when unchecked', () => {
      const form = document.createElement('form');
      document.body.append(form);
      const { el } = mount({ name: 'subscribe' }, form);
      expect(submittedBy(el)).toBeNull();
      expect(new FormData(form).get('subscribe')).toBeNull();

      const control = el.querySelector<HTMLElement>('[role="checkbox"]');
      if (!control) throw new Error('checkbox control not rendered');
      control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(submittedBy(el)).toBe('on');
    });

    it('contributes a caller-supplied value instead of the "on" default', () => {
      const { el } = mount({ defaultChecked: true, name: 'subscribe', value: 'yes' });
      expect(submittedBy(el)).toBe('yes');
    });

    it('starting indeterminate+unchecked contributes null until activated, then "on"', () => {
      const { control, el } = mount({ indeterminate: true, name: 'subscribe' });
      expect(submittedBy(el)).toBeNull();
      key(control, ' ');
      expect(submittedBy(el)).toBe('on');
    });

    it('honors formResetCallback (base-provided): resets the draft back to the initial checked+indeterminate state', async () => {
      const { control, el } = mount({ indeterminate: true });
      key(control, ' ');
      await el.updateComplete;
      expect(control).toHaveAttribute('data-state', 'checked');
      expect(submittedBy(el)).toBe('on');

      el.formResetCallback();
      await el.updateComplete;
      expect(control).toHaveAttribute('data-state', 'indeterminate');
      expect(control).toHaveAttribute('aria-checked', 'mixed');
      expect(submittedBy(el)).toBeNull();
    });

    it('blocks toggling in a disabled fieldset', async () => {
      const fieldset = document.createElement('fieldset');
      document.body.append(fieldset);
      const { control, onChange, el } = mount({}, fieldset);
      fieldset.disabled = true;
      await el.updateComplete;
      expect(control).toHaveAttribute('data-disabled');
      key(control, ' ');
      expect(onChange).not.toHaveBeenCalled();

      fieldset.disabled = false;
      await el.updateComplete;
      key(control, ' ');
      expect(onChange).toHaveBeenLastCalledWith(true);
    });
  });
});

// Card-styled selectable layout. These assert the layout's central constraint ("visual
// layout, not new interaction behavior"): exact child structure, and cross-layout attribute equality for the
// same logical state. A full `outerHTML` snapshot would be flaky here: lit-html's dev-mode comment
// markers embed a per-process random template id (`<!--?lit$<random>$-->`), so a literal string
// comparison of rendered markup is not reproducible across runs.
describe('CheckboxElement — inline layout markup', () => {
  it('omitting `layout` and passing `layout: "inline"` render identical markup', () => {
    // Normalize the per-instance auto id (`sb-checkbox-<seq>`, a package-wide monotonic counter):
    // the only expected difference between two separately mounted instances.
    const normalize = (html: string): string =>
      html.replaceAll(/sb-checkbox-\d+/g, 'sb-checkbox-N');
    const { el: elOmitted } = mount({ defaultChecked: true, label: 'Subscribe' });
    const { el: elDefault } = mount({ defaultChecked: true, label: 'Subscribe', layout: 'inline' });
    expect(normalize(elOmitted.innerHTML)).toBe(normalize(elDefault.innerHTML));
  });

  it('renders exactly two children — <label> then <button> as SIBLINGS, no wrapper introduced', () => {
    const { el } = mount({ label: 'Subscribe' });
    expect(el.children).toHaveLength(2);
    expect(el.children[0]?.tagName).toBe('LABEL');
    expect(el.children[1]?.tagName).toBe('BUTTON');
  });

  it('`rootClass` merges onto the button (the override contract)', () => {
    const { control } = mount({ rootClass: 'ring-4' });
    expect(control.className).toContain('ring-4');
    expect(control.className).toContain('sb:h-5 sb:w-5'.split(' ')[0]!); // the boxBase-derived box survives
  });
});

describe('CheckboxElement — card layout', () => {
  it('nests the button INSIDE the label (wrap-the-control), unlike the inline layout’s siblings', () => {
    const { el } = mount({ label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    const button = el.querySelector('[role="checkbox"]');
    expect(label).not.toBeNull();
    expect(button).not.toBeNull();
    expect(label?.contains(button)).toBe(true);
  });

  it('role/aria-checked/data-state are IDENTICAL to the inline layout for the same logical state — the AC’s central constraint', () => {
    const { control: defaultControl } = mount({ defaultChecked: true, indeterminate: true });
    const { control: cardControl } = mount({
      defaultChecked: true,
      indeterminate: true,
      layout: 'card',
    });
    expect(cardControl.getAttribute('role')).toBe(defaultControl.getAttribute('role'));
    expect(cardControl.getAttribute('aria-checked')).toBe(
      defaultControl.getAttribute('aria-checked')
    );
    expect(cardControl.getAttribute('data-state')).toBe(defaultControl.getAttribute('data-state'));
  });

  it('there is exactly ONE focusable/interactive element — the button — no second focusable control introduced', () => {
    const { el } = mount({ label: 'Subscribe', layout: 'card' });
    const focusable = el.querySelectorAll('button, [tabindex], input, select, textarea, a[href]');
    expect(focusable).toHaveLength(1);
    expect(focusable[0]?.getAttribute('role')).toBe('checkbox');
  });

  it('clicking anywhere in the card (the label, NOT the button) activates the control — whole-card click target', () => {
    const { el, onChange } = mount({ label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    if (!label) throw new Error('card label not rendered');
    label.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it('the card carries a non-color forced-colors channel for BOTH checked and indeterminate', () => {
    const { el: checkedEl } = mount({ defaultChecked: true, layout: 'card' });
    const { el: mixedEl } = mount({ indeterminate: true, layout: 'card' });
    const checkedLabel = checkedEl.querySelector('label');
    const mixedLabel = mixedEl.querySelector('label');
    expect(checkedLabel?.className).toContain('sb:forced-colors:data-[state=checked]:border-2');
    expect(checkedLabel?.className).toContain(
      'sb:forced-colors:data-[state=checked]:[border-color:Highlight]'
    );
    expect(mixedLabel?.className).toContain('sb:forced-colors:data-[state=indeterminate]:border-2');
    expect(mixedLabel?.className).toContain(
      'sb:forced-colors:data-[state=indeterminate]:[border-color:Highlight]'
    );
  });

  it('disabled uses a muted TEXT TOKEN on the label span, never opacity on the card container', () => {
    const { el } = mount({ disabled: true, label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    const span = el.querySelector('span[data-disabled]');
    expect(label?.className).not.toContain('opacity-');
    expect(span?.className).toContain('sb:data-[disabled]:text-text-muted');
    expect(span).toHaveAttribute('data-disabled');
  });

  it('renders no fixed height utility on the card', () => {
    const { el } = mount({ label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    expect(label?.className).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
    expect(label?.className).not.toMatch(/(^|\s)(?:sb:)?h-\[/);
  });

  it('`rootClass` merges onto the CARD (the label), not the button, in card mode', () => {
    const { el } = mount({ rootClass: 'ring-4', layout: 'card' });
    const label = el.querySelector('label');
    const button = el.querySelector('[role="checkbox"]');
    expect(label?.className).toContain('ring-4');
    expect(button?.className).not.toContain('ring-4');
  });

  it('the card shows a focus-visible ring via has-[:focus-visible] (visible on the CARD, not just the tiny box)', () => {
    const { el } = mount({ label: 'Subscribe', layout: 'card' });
    const label = el.querySelector('label');
    expect(label?.className).toContain('sb:has-[:focus-visible]:ring-focus');
  });
});

describe('CheckboxElement — state written by the host', () => {
  it('shows a written `checked` and `indeterminate`, and reports nothing', async () => {
    const { control, el, onChange } = mount();
    el.checked = true;
    await el.updateComplete;
    expect(control).toHaveAttribute('data-state', 'checked');
    el.indeterminate = true;
    await el.updateComplete;
    expect(control).toHaveAttribute('aria-checked', 'mixed');
    expect(submittedBy(el)).toBe('on');
    el.indeterminate = false;
    await el.updateComplete;
    expect(control).toHaveAttribute('data-state', 'checked');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('checkbox() writes both on every render, which undoes a change the host refused', async () => {
    const onChange = vi.fn();
    const template = () =>
      checkbox({ checked: false, indeterminate: true, label: 'All', onChange });
    const host = renderInto(template());
    const el = host.querySelector('sb-checkbox')!;
    el.querySelector('button')!.click();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true, expect.any(Event));
    expect([el.checked, el.indeterminate]).toEqual([true, false]);
    render(template(), host);
    expect([el.checked, el.indeterminate]).toEqual([false, true]);
  });
});
