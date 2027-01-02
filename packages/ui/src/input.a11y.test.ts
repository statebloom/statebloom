import './test-setup.js';
import { html, render } from '@statebloom/view';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { server, userEvent } from 'vitest/browser';
import type { AutocompleteToken } from './autocomplete.js';
import { defineInput, input, type InputElement } from './input.js';
import { renderInto, taskEnd } from './declared.test.support.js';
import { descriptionIdOf } from './error-description.test.support.js';

beforeAll(() => defineInput());

function mount(options: Partial<InputElement> = {}): InputElement {
  const el = Object.assign(document.createElement('sb-input'), { label: 'Full name', ...options });
  document.body.append(el);
  return el;
}

/** Set `options` on a mounted element and wait for the render. */
async function update(el: InputElement, options: Partial<InputElement>): Promise<void> {
  await Object.assign(el, options).updateComplete;
}

const inputOf = (el: InputElement): HTMLInputElement => el.querySelector('input')!;

afterEach(() => {
  document.body.replaceChildren();
});

describe('InputElement a11y', () => {
  it('renders a <label> programmatically associated with the <input>', () => {
    const el = mount({ label: 'Email address' });
    const label = el.querySelector('label')!;
    const input = inputOf(el);
    expect(label.textContent?.trim()).toBe('Email address');
    expect(label.getAttribute('for')).toBe(input.id);
    expect(input.id).not.toBe('');
  });

  it('shows the default value and reports typing with the new value', () => {
    const el = mount({ defaultValue: 'ada' });
    const control = inputOf(el);
    expect(control.value).toBe('ada');
    const heard: string[] = [];
    el.addEventListener('input', () => heard.push(el.value));

    control.value = 'ada lovelace';
    control.dispatchEvent(new Event('input', { bubbles: true }));
    expect(heard).toEqual(['ada lovelace']);
  });

  it('is keyboard-focusable (real focus lands on the native input)', () => {
    const el = mount();
    const input = inputOf(el);
    input.focus();
    expect(document.activeElement).toBe(input);
  });

  it('exposes validity on BOTH channels: aria-invalid (a11y) and data-invalid (styling seam, ADR-0008)', () => {
    const el = mount({ errorMessage: 'Name is required', invalid: true });
    const input = inputOf(el);

    // a11y channel
    expect(input.getAttribute('aria-invalid')).toBe('true');
    // styling seam: bare presence, never a stringy value
    expect(el.hasAttribute('data-invalid')).toBe(true);
    expect(el.getAttribute('data-invalid')).toBe('');

    // error message announced + associated
    const error = el.querySelector('[role="alert"]')!;
    expect(error.textContent?.trim()).toBe('Name is required');
    expect(input.getAttribute('aria-describedby')).toBe(descriptionIdOf(error));
  });

  it('keeps aria-invalid while invalid stays true across input events ', async () => {
    const el = mount({ errorMessage: 'x', invalid: true });
    const control = inputOf(el);
    control.value = 'a';
    control.dispatchEvent(new Event('input', { bubbles: true }));
    await el.updateComplete;
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(el.hasAttribute('data-invalid')).toBe(true);

    // clearing invalid renders "false"
    await update(el, { invalid: false });
    expect(control.getAttribute('aria-invalid')).toBe('false');
  });

  it('drops data-invalid (absent, not "false") and describedby when valid', () => {
    const el = mount({ errorMessage: 'unused', invalid: false });
    const input = inputOf(el);
    expect(el.hasAttribute('data-invalid')).toBe(false);
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('reflects required and disabled onto the native input', () => {
    const el = mount({ disabled: true, required: true });
    const input = inputOf(el);
    expect(input.required).toBe(true);
    expect(input.disabled).toBe(true);
  });

  // The override contract: the `class` passthrough is merged via tailwind-merge, so a conflicting
  // consumer utility deterministically beats the primitive default on the <input>.
  it('lets a conflicting consumer class deterministically win the primitive default', () => {
    const el = mount({ rootClass: 'h-20' });
    const input = inputOf(el);
    const cls = input.getAttribute('class') ?? '';
    expect(cls).toContain('h-20');
    expect(cls).not.toContain('sb:h-10');
  });

  // Invalid state gets a second, non-color channel: border width (1px to 2px) alongside the color
  // swap, so the signal does not rely on color alone. tailwind-merge resolves the conflicting
  // `border` (from the shared base) vs `border-2` utility group deterministically to `border-2`,
  // verified directly here rather than assumed.
  it('thickens the border (border-2) in addition to the color swap when invalid', () => {
    const el = mount({ errorMessage: 'Name is required', invalid: true });
    const input = inputOf(el);
    const cls = input.getAttribute('class') ?? '';
    expect(cls).toContain('sb:border-danger');
    expect(cls).toContain('sb:border-2');
  });

  // border-2/border-danger alone is still color+width, both of which forced-colors
  // can flatten (width survives, but pairs with a same-width unselected/valid sibling in some
  // themes' `border-border-control`; color never survives). `border-style: dashed` is the added
  // channel that is never color-adjusted and never coincides with the valid state's implicit
  // `solid`.
  it('adds a forced-colors border-style channel (dashed) when invalid, absent when valid', () => {
    const invalidCls = inputOf(
      mount({ errorMessage: 'Name is required', invalid: true })
    ).getAttribute('class');
    const validCls = inputOf(mount({ invalid: false })).getAttribute('class');
    expect(invalidCls).toContain('sb:forced-colors:border-dashed');
    expect(validCls).not.toContain('sb:forced-colors:border-dashed');
    expect(invalidCls).not.toContain('forced-color-adjust');
  });

  it('stays at the default 1px border (no border-2) when valid', () => {
    const el = mount({ invalid: false });
    const input = inputOf(el);
    const cls = input.getAttribute('class') ?? '';
    expect(cls).toContain('sb:border-border-control');
    expect(cls).not.toContain('sb:border-2');
  });

  // Hint text: persistent help, visually associated via a dedicated <p>, and folded into
  // aria-describedby (never dropped, never replacing the error).
  describe('hint', () => {
    it('renders hint text in a dedicated element and wires it via aria-describedby (hint-only)', () => {
      const el = mount({ hint: 'Use your work email address' });
      const input = inputOf(el);
      const hint = el.querySelector('p:not([role="alert"])');
      expect(hint?.textContent?.trim()).toBe('Use your work email address');
      expect(hint?.id).toBeTruthy();
      expect(input.getAttribute('aria-describedby')).toBe(hint?.id);
    });

    it('omits aria-describedby entirely (not an empty string) with neither hint nor error', () => {
      const el = mount();
      const input = inputOf(el);
      expect(input.hasAttribute('aria-describedby')).toBe(false);
    });

    it('composes hint + error together, hint id first, when both are present', () => {
      const el = mount({
        errorMessage: 'Name is required',
        hint: 'Use your legal name',
        invalid: true,
      });
      const input = inputOf(el);
      const hint = el.querySelector('p:not([role="alert"])')!;
      const error = el.querySelector('[role="alert"]')!;
      expect(input.getAttribute('aria-describedby')).toBe(`${hint.id} ${descriptionIdOf(error)}`);
      // Neither source silently replaces the other — both markup nodes still exist and are correct.
      expect(hint.textContent?.trim()).toBe('Use your legal name');
      expect(error.textContent?.trim()).toBe('Name is required');
    });

    it('keeps the hint (and its describedby entry) even while an error is also showing — error-only case is unaffected', () => {
      const el = mount({ errorMessage: 'Name is required', invalid: true });
      const input = inputOf(el);
      expect(el.querySelector('p:not([role="alert"])')).toBeNull();
      const error = el.querySelector('[role="alert"]')!;
      expect(input.getAttribute('aria-describedby')).toBe(descriptionIdOf(error));
    });

    it('drops the hint element (and its describedby entry) once hint is cleared', async () => {
      const el = mount({ hint: 'Use your legal name' });
      await update(el, { hint: undefined });
      const input = inputOf(el);
      expect(el.querySelector('p:not([role="alert"])')).toBeNull();
      expect(input.hasAttribute('aria-describedby')).toBe(false);
    });
  });

  // Browser-assistance metadata: a closed allow-list forwarded verbatim to the native
  // <input>, no unrestricted passthrough.
  describe('browser-assistance metadata', () => {
    it('forwards autocomplete from the closed token union', () => {
      const el = mount({ autocomplete: 'email' });
      expect(inputOf(el).getAttribute('autocomplete')).toBe('email');
    });

    it.each([
      'country',
      'tel-national',
      'additional-name',
      'bday-year',
      'shipping address-line1',
      'billing work email',
      'section-gift shipping home tel',
    ] as const)('forwards autocomplete="%s"', (autocomplete) => {
      expect(inputOf(mount({ autocomplete })).getAttribute('autocomplete')).toBe(autocomplete);
    });

    it('rejects values outside the autofill grammar at compile time', () => {
      const rejected: Array<AutocompleteToken | undefined> = [
        // @ts-expect-error a misspelled token
        'adress-line1',
        // @ts-expect-error a contact qualifier on a field that takes none
        'home street-address',
        // @ts-expect-error the address scope precedes the contact qualifier
        'work billing tel',
      ];
      expect(rejected).toHaveLength(3);
    });

    it('omits autocomplete when not provided', () => {
      const el = mount();
      expect(inputOf(el).hasAttribute('autocomplete')).toBe(false);
    });

    it('forwards inputMode as the lowercase native inputmode attribute', () => {
      const el = mount({ inputMode: 'numeric' });
      expect(inputOf(el).getAttribute('inputmode')).toBe('numeric');
    });

    it('forwards enterKeyHint as the lowercase native enterkeyhint attribute', () => {
      const el = mount({ enterKeyHint: 'search' });
      expect(inputOf(el).getAttribute('enterkeyhint')).toBe('search');
    });
  });

  // See the "max length, focus, and ids" section of `packages/ui/README.md` for the decisions these
  // tests encode; each `it` names the AC it backs.
  describe('max length, focus, and ids', () => {
    // AC1: max-length is a hard input truncation (a UX affordance that prevents an impossible
    // state), not validation feedback, and the sibling `DeclarativeField` primitive treats it the
    // same way. Here it is optional.
    it('forwards maxLength to the native maxlength attribute and IDL property', () => {
      const el = mount({ maxLength: 6 });
      const input = inputOf(el);
      expect(input.getAttribute('maxlength')).toBe('6');
      expect(input.maxLength).toBe(6);
    });

    it('omits maxlength entirely (no attribute) when maxLength is not configured', () => {
      const el = mount();
      expect(inputOf(el).hasAttribute('maxlength')).toBe(false);
    });

    it('drops maxlength when it is unset', async () => {
      const el = mount({ maxLength: 6 });
      await update(el, { maxLength: undefined });
      expect(inputOf(el).hasAttribute('maxlength')).toBe(false);
    });

    // AC1's authoring rule: a silently-swallowed keystroke needs an explanation, and `hint` is the
    // channel that provides one (folded into aria-describedby, persistent, visible before the user
    // hits the limit). The pairing is documented, not enforced (the same posture as the
    // `invalid` + `errorMessage` pairing), so this asserts the two genuinely compose.
    it('composes maxLength with an explanatory hint, which stays in aria-describedby', () => {
      const el = mount({ hint: 'Six digits', maxLength: 6 });
      const input = inputOf(el);
      const hint = el.querySelector('p:not([role="alert"])')!;
      expect(input.getAttribute('maxlength')).toBe('6');
      expect(input.getAttribute('aria-describedby')).toBe(hint.id);
      expect(hint.textContent?.trim()).toBe('Six digits');
    });

    // The tag has no `tabindex`, so `focus()` on it reaches the native input.
    it('delegates host focus() to the inner native input', () => {
      const el = mount();
      el.focus();
      expect(document.activeElement).toBe(inputOf(el));
    });

    // AC3: no caller-chosen id escape hatch. The generated id is internal wiring for
    // `<label for>`/`aria-describedby`; the external hooks are `testId`, `name`, and the accessible
    // name. A pinned caller id would become a duplicate-id a11y defect the moment the same config
    // rendered twice, which is what the per-instance sequence prevents.
    it('gives every instance its own unique internal id, so two mounts never collide', () => {
      const first = inputOf(mount({ label: 'Code' }));
      const second = inputOf(mount({ label: 'Code' }));
      expect(first.id).not.toBe(second.id);
      expect(first.id).toMatch(/^sb-input-\d+$/);
      // Each label points at its own input: the property a pinned id would break.
      expect(first.closest('sb-input')!.querySelector('label')!.getAttribute('for')).toBe(first.id);
      expect(second.closest('sb-input')!.querySelector('label')!.getAttribute('for')).toBe(
        second.id
      );
    });
  });

  // the full state matrix keeps correct accessible name/description/state.
  describe('accessible name/description/state matrix', () => {
    it('required + invalid + disabled + hint + error all report correctly together', () => {
      const el = mount({
        disabled: true,
        errorMessage: 'Name is required',
        hint: 'Use your legal name',
        invalid: true,
        label: 'Full name',
        required: true,
      });
      const input = inputOf(el);
      const label = el.querySelector('label')!;
      const hint = el.querySelector('p:not([role="alert"])')!;
      const error = el.querySelector('[role="alert"]')!;

      // Accessible name still comes from the associated <label>.
      expect(label.getAttribute('for')).toBe(input.id);
      // Accessible description is the hint+error chain, in that order.
      expect(input.getAttribute('aria-describedby')).toBe(`${hint.id} ${descriptionIdOf(error)}`);
      // State channels.
      expect(input.required).toBe(true);
      expect(input.disabled).toBe(true);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(el.hasAttribute('data-invalid')).toBe(true);
    });
  });
});

// VoiceOver with Safari says "Maya selected" over the label when WebKit builds the wrapper around the
// text of a field that has the focus (#467). Hiding the wrapper shows whether it is there already.
describe.skipIf(server.browser !== 'webkit')('InputElement — the wrapper WebKit builds', () => {
  const height = (input: HTMLInputElement): number => {
    const style = document.createElement('style');
    style.textContent = `input { height: auto !important; }
      input::-webkit-textfield-decoration-container { display: none !important; }`;
    document.body.append(style);
    const { height: hidden } = input.getBoundingClientRect();
    style.remove();
    return hidden;
  };

  it('is there before the first focus of a filled field, and the caret stays at the end', () => {
    const empty = inputOf(mount());
    const filled = inputOf(mount({ defaultValue: 'Maya' }));
    expect(height(filled)).toBeLessThan(height(empty));
    expect(filled.hasAttribute('list')).toBe(false);
    filled.focus();
    expect([filled.selectionStart, filled.selectionEnd]).toEqual([4, 4]);
  });

  it('is built for a value and a type that come later, and not under the caret', async () => {
    const el = mount();
    const input = inputOf(el);
    const empty = height(input);
    input.focus();
    await update(el, { value: 'Maya' });
    expect(height(input)).toBe(empty);
    input.blur();
    await update(el, { type: 'email', value: 'm@example' });
    expect(height(input)).toBeLessThan(empty);
  });
});

// What VoiceOver with Safari needs to read the label of a filled field that a script focuses (#537).
// No engine tells what a screen reader says, so this checks the write the runs with VoiceOver showed to
// matter.
describe.skipIf(server.browser !== 'webkit')('InputElement — the first focus by script', () => {
  /** Every value written to the field from now on. */
  const writes = (input: HTMLInputElement): string[] => {
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
    const written: string[] = [];
    Object.defineProperty(input, 'value', {
      ...native,
      set(value: string) {
        written.push(value);
        native.set!.call(this, value);
      },
    });
    return written;
  };

  it.each([
    ['text', 'Maya'],
    ['email', 'maya@example'],
  ] as const)('writes the value of a filled %s field again, once', (type, value) => {
    const input = inputOf(mount({ defaultValue: value, type }));
    const written = writes(input);
    input.focus();
    expect(written).toEqual(['', value]);
    input.blur();
    input.focus();
    expect(written).toHaveLength(2);
  });

  it('writes it when the field had the focus only while it was empty', async () => {
    const el = mount();
    const input = inputOf(el);
    input.focus();
    input.blur();
    await update(el, { value: 'Maya' });
    const written = writes(input);
    input.focus();
    expect(written).toEqual(['', 'Maya']);
  });

  it('writes it after the user filled an empty field and left it', async () => {
    const input = inputOf(mount());
    input.focus();
    await userEvent.keyboard('Maya');
    input.blur();
    const written = writes(input);
    input.focus();
    expect(written).toEqual(['', 'Maya']);
  });

  it('leaves an autofocus field to the focusing steps of the browser', () => {
    const input = inputOf(mount({ autofocus: true, defaultValue: 'Maya' }));
    input.blur();
    const written = writes(input);
    input.focus();
    expect(written).toEqual([]);
  });
});

describe('InputElement — focus on a filled field', () => {
  // The write on the first focus must not take away what Tab selects, in a type whose selection no
  // script can read either.
  it.each([
    ['text', 'Maya'],
    ['email', 'maya@example'],
  ] as const)('by Tab lets typing replace the value of a %s field', async (type, value) => {
    const before = document.createElement('button');
    document.body.append(before);
    const input = inputOf(mount({ defaultValue: value, type }));
    before.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(input);
    await userEvent.keyboard('x');
    expect(input.value).toBe('x');
  });
});

// Two bindings (ADR-0041 §3): `defaultValue` starts the field and leaves typing alone, `value` drives it.
describe('InputElement — value and defaultValue', () => {
  const type = (el: InputElement, value: string): void => {
    inputOf(el).value = value;
    inputOf(el).dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('keeps what was typed when other options change, as when a password is shown', async () => {
    const el = mount({ type: 'password' });
    const control = inputOf(el);
    type(el, 'hunter2');
    await update(el, {
      suffixAddon: { content: html`<button type="button">Hide</button>`, kind: 'action' },
      type: 'text',
    });
    expect(inputOf(el)).toBe(control);
    expect(control.type).toBe('text');
    expect(control.value).toBe('hunter2');
    await update(el, { suffixAddon: undefined, type: 'password' });
    expect(control.value).toBe('hunter2');
    expect(el.value).toBe('hunter2');
  });

  it('a new default leaves typing alone, a written value replaces it, both in the same call', () => {
    const el = mount({ defaultValue: 'ada' });
    type(el, 'ada lovelace');
    el.defaultValue = 'grace';
    expect(inputOf(el).value).toBe('ada lovelace');
    el.value = '';
    expect(inputOf(el).value).toBe('');
    el.value = 'grace';
    expect(inputOf(el).value).toBe('grace');
  });

  it('input() writes `value` on every render, which undoes an edit the host refused', async () => {
    const onInput = vi.fn();
    const template = (placeholder: string) =>
      input({ label: 'Name', onInput, placeholder, value: 'ada' });
    const host = renderInto(template('a'));
    const el = host.querySelector('sb-input')!;
    type(el, 'ada!');
    expect(onInput).toHaveBeenCalledExactlyOnceWith('ada!', expect.any(InputEvent));
    render(template('b'), host);
    expect(inputOf(el).value).toBe('ada');
    await el.updateComplete;
    expect(inputOf(el).placeholder).toBe('b');
  });

  it('input() with `defaultValue` leaves an edit alone', () => {
    const template = (placeholder: string) =>
      input({ defaultValue: 'ada', label: 'Name', placeholder });
    const host = renderInto(template('a'));
    const el = host.querySelector('sb-input')!;
    type(el, 'ada!');
    render(template('b'), host);
    expect(inputOf(el).value).toBe('ada!');
  });
});

// `hideLabel`, the convention `combobox`/`checkbox`/`switch`/`slider`/`date-picker` share, so a dense
// toolbar can use the primitive without a layout change or an escape hatch. The label must stay in
// the accessibility tree: visually hidden, never `hidden`/`display:none`.
describe('InputElement — hideLabel', () => {
  it('visually hides the label while keeping it associated and in the accessibility tree', () => {
    const el = mount({ hideLabel: true, label: 'Search tasks' });
    const label = el.querySelector('label')!;
    const input = inputOf(el);
    expect(label.className).toContain('sb:sr-only');
    // Still a real, associated, non-empty label.
    expect(label.textContent?.trim()).toBe('Search tasks');
    expect(label.getAttribute('for')).toBe(input.id);
    expect(label.hasAttribute('hidden')).toBe(false);
  });

  it('leaves the visible-label default untouched when omitted', () => {
    const label = mount({ label: 'Full name' }).querySelector('label')!;
    expect(label.className).toBe('sb:text-sm sb:font-semibold sb:text-app-fg');
    expect(label.className).not.toContain('sb:sr-only');
  });

  it('honours hideLabel on the ADDON path too, not just the bare-input path', () => {
    const el = mount({
      hideLabel: true,
      label: 'Search tasks',
      prefixAddon: { content: html`<span>@</span>`, kind: 'icon' },
    });
    const label = el.querySelector('label')!;
    expect(label.className).toContain('sb:sr-only');
    expect(label.getAttribute('for')).toBe(inputOf(el).id);
  });

  it('toggles back to the visible label when hideLabel is cleared on a live element', async () => {
    const el = mount({ hideLabel: true, label: 'Search tasks' });
    await update(el, { hideLabel: false });
    expect(el.querySelector('label')!.className).not.toContain('sb:sr-only');
  });
});

describe('native form reset', () => {
  const mountInForm = (options: Partial<InputElement>): [HTMLFormElement, InputElement] => {
    const form = document.createElement('form');
    document.body.append(form);
    const el = mount({ name: 'name', ...options });
    form.append(el);
    return [form, el];
  };
  const type = (input: HTMLInputElement, value: string): void => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it.each(['text', 'password'] as const)(
    'keeps an untouched seeded %s value in the DOM and in FormData ',
    (kind) => {
      const [form, el] = mountInForm({ defaultValue: 'seed', type: kind });
      const input = inputOf(el);
      expect(input.value).toBe('seed');

      form.reset();

      expect(input.value).toBe('seed');
      expect(new FormData(form).get('name')).toBe('seed');
      expect(el.value).toBe('seed');
    }
  );

  it.each(['text', 'password'] as const)(
    'restores the seed after typing a different %s value and back to the seed ',
    (kind) => {
      const [form, el] = mountInForm({ defaultValue: 'seed', type: kind });
      const input = inputOf(el);

      type(input, 'edited');
      type(input, 'seed');
      form.reset();

      expect(input.value).toBe('seed');
      expect(new FormData(form).get('name')).toBe('seed');
    }
  );

  it.each(['text', 'password'] as const)(
    'restores the seed over an edited %s value that differs from the baseline ',
    (kind) => {
      const [form, el] = mountInForm({ defaultValue: 'seed', type: kind });
      const input = inputOf(el);

      type(input, 'edited');
      form.reset();

      expect(input.value).toBe('seed');
      expect(new FormData(form).get('name')).toBe('seed');
      expect(el.value).toBe('seed');
    }
  );

  it('keeps an empty-seeded field empty after reset', () => {
    const [form, el] = mountInForm({});
    const input = inputOf(el);

    type(input, 'typed');
    form.reset();

    expect(input.value).toBe('');
    expect(new FormData(form).get('name')).toBe('');
  });

  it('resets to the latest default, and not to a written value', () => {
    const [form, el] = mountInForm({ defaultValue: 'one' });
    el.defaultValue = 'two';
    el.value = 'three';

    form.reset();

    expect(inputOf(el).value).toBe('two');
    expect(new FormData(form).get('name')).toBe('two');
  });
});

// The workaround for #467 sets `list="none"` on the inner field and removes it again. A `list` the
// app put there is the app's: it must survive every render that would otherwise run the workaround.
describe('InputElement — the list attribute the workaround touches', () => {
  // The workaround's own set/remove is invisible once it finishes, so the test records the `list`
  // mutations of the field.
  it('applies the workaround to a filled field without a list: set to none, then removed', async () => {
    const el = mount();
    const input = inputOf(el);
    const writes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => void writes.push(...records));
    observer.observe(input, { attributeFilter: ['list'], attributes: true });
    await update(el, { value: 'Maya' });
    await taskEnd();
    observer.disconnect();
    expect(writes).toHaveLength(2);
    expect(input.hasAttribute('list')).toBe(false);
  });

  it('keeps a list the app set on the field before a render that would apply the workaround', async () => {
    const el = mount({ defaultValue: 'Maya' });
    const input = inputOf(el);
    input.setAttribute('list', 'app-options');
    const writes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => void writes.push(...records));
    observer.observe(input, { attributeFilter: ['list'], attributes: true });
    await update(el, { type: 'email' });
    await taskEnd();
    observer.disconnect();
    expect(writes).toEqual([]);
    expect(input.getAttribute('list')).toBe('app-options');
  });

  it('keeps a list the app set after the first focus and blur, through a later re-render', async () => {
    const el = mount({ defaultValue: 'Maya' });
    const input = inputOf(el);
    input.focus();
    input.setAttribute('list', 'app-options');
    input.blur();
    await update(el, { type: 'email' });
    expect(input.getAttribute('list')).toBe('app-options');
  });
});
