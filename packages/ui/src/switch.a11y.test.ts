import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SwitchElement, type SwitchConfiguration } from './switch.js';

beforeAll(() => {
  if (!customElements.get('sb-switch')) {
    customElements.define('sb-switch', SwitchElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

interface Mounted {
  control: HTMLElement;
  el: SwitchElement;
  onChange: ReturnType<typeof vi.fn>;
}

function mount(
  overrides: Partial<SwitchConfiguration> = {},
  parent: HTMLElement = document.body
): Mounted {
  const el = document.createElement('sb-switch') as SwitchElement;
  parent.append(el);
  const onChange = vi.fn();
  el.configuration = { checked: false, label: 'Wi-Fi', onChange, ...overrides };
  const control = el.querySelector<HTMLElement>('[role="switch"]');
  if (!control) throw new Error('switch control not rendered');
  return { control, el, onChange };
}

const key = (target: HTMLElement, k: string, opts: Partial<KeyboardEventInit> = {}): void =>
  void target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...opts })
  );

describe('SwitchElement a11y', () => {
  it('renders role=switch with aria-checked/data-state reflecting the initial off state', () => {
    const { control } = mount({ checked: false });
    expect(control).toHaveAttribute('role', 'switch');
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'off');
  });

  it('renders aria-checked=true/data-state=on when initially checked', () => {
    const { control } = mount({ checked: true });
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'on');
  });

  it('toggles on Space keydown, firing onChange with the new boolean', () => {
    const { control, onChange } = mount({ checked: false });
    key(control, ' ');
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'on');

    key(control, ' ');
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('data-state', 'off');
  });

  it('toggles on Enter keydown, firing onChange with the new boolean', () => {
    const { control, onChange } = mount({ checked: false });
    key(control, 'Enter');
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'on');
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
    expect(control).toHaveAttribute('data-state', 'off');
  });

  it('exposes a visible focus ring via focus-visible: utilities', () => {
    const { control } = mount();
    expect(control.className).toContain('focus-visible:ring');
    expect(control.className).toContain('ring-focus-ring');
  });

  it('renders a self-owned label associated to the switch id via for + aria-labelledby', () => {
    const { control, el } = mount({ label: 'Wi-Fi' });
    const label = el.querySelector('label');
    expect(label).not.toBeNull();
    expect(label?.textContent?.trim()).toBe('Wi-Fi');
    expect(label?.getAttribute('for')).toBe(control.id);
    expect(label?.id).not.toBe('');
    expect(control).toHaveAttribute('aria-labelledby', label!.id);
  });

  it('visually hides the label (sr-only) when hideLabel is set, while keeping the association', () => {
    const { control, el } = mount({ hideLabel: true, label: 'Wi-Fi' });
    const label = el.querySelector('label');
    expect(label?.className).toContain('sr-only');
    expect(control).toHaveAttribute('aria-labelledby', label!.id);
  });

  describe('form association', () => {
    it('contributes the default "on" value when checked, and null when unchecked', () => {
      const form = document.createElement('form');
      document.body.append(form);
      const { el } = mount({ checked: false, name: 'wifi' }, form);
      // jsdom's `attachInternals()` does not implement `setFormValue`/`setValidity`/`reportValidity`
      // (see form-associated-element.ts's `FallbackFormInternalsPort`), so a form-associated custom
      // element's value never reaches jsdom's own `FormData` construction. The base class exposes
      // `serializedFormValue` so tests can assert form-value semantics deterministically despite that
      // jsdom gap; production browsers wire the value through `ElementInternals.setFormValue` and the
      // host's `name` attribute into a real `FormData`.
      expect(el.serializedFormValue).toBeNull();
      expect(new FormData(form).get('wifi')).toBeNull();

      const control = el.querySelector<HTMLElement>('[role="switch"]');
      if (!control) throw new Error('switch control not rendered');
      control.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(el.serializedFormValue).toBe('on');
    });

    it('contributes a caller-supplied value instead of the "on" default', () => {
      const { el } = mount({ checked: true, name: 'wifi', value: 'enabled' });
      expect(el.serializedFormValue).toBe('enabled');
    });

    it('honors formResetCallback (base-provided): resets the draft back to the initial checked state', () => {
      const { control, el } = mount({ checked: true });
      key(control, ' ');
      expect(control).toHaveAttribute('aria-checked', 'false');

      el.formResetCallback();
      expect(control).toHaveAttribute('aria-checked', 'true');
      expect(control).toHaveAttribute('data-state', 'on');
      expect(el.serializedFormValue).toBe('on');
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

describe('SwitchElement — key repeat', () => {
  it('a repeated keydown does not toggle again', () => {
    for (const k of [' ', 'Enter']) {
      const { control, onChange } = mount({ checked: false });
      const first = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
      control.dispatchEvent(first);
      expect(first.defaultPrevented).toBe(true);
      expect(onChange).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 4; i++) {
        const again = new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: k,
          repeat: true,
        });
        control.dispatchEvent(again);
        expect(again.defaultPrevented).toBe(true);
      }
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(control).toHaveAttribute('aria-checked', 'true');
      key(control, k);
      expect(onChange).toHaveBeenCalledTimes(2);
    }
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
});

// Same state-shaped-primitive contract as `checkbox.ts`: see that file's counterpart suite and
// `configurationIdentity()`'s override here for the reasoning.
describe('SwitchElement — caller-pushed state', () => {
  it('re-setting .configuration with a different `checked` re-renders the new state', () => {
    const { control, el } = mount({ checked: false });
    expect(control).toHaveAttribute('aria-checked', 'false');

    el.configuration = { checked: true, label: 'Notifications' };

    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'on');
  });

  it('re-setting .configuration with a different `value` refreshes the submitted form value', () => {
    const { el } = mount({ checked: true, value: 'yes' });
    expect(el.serializedFormValue).toBe('yes');

    el.configuration = { checked: true, label: 'Notifications', value: 'enabled' };

    expect(el.serializedFormValue).toBe('enabled');
  });
});

describe('SwitchElement — configuration-disabled form value', () => {
  it('a checked disabled switch contributes null and recovers on re-enable ', () => {
    const { el } = mount({ checked: true, disabled: true, name: 'wifi' });
    expect(el.serializedFormValue).toBeNull();
    el.configuration = { checked: true, disabled: false, label: 'Wi-Fi', name: 'wifi' };
    expect(el.serializedFormValue).toBe('on');
    el.configuration = { checked: true, disabled: true, label: 'Wi-Fi', name: 'wifi' };
    expect(el.serializedFormValue).toBeNull();
  });
});
