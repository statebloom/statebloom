import './test-setup.js';
import { html } from '@statebloom/view';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { server } from 'vitest/browser';
import { InputElement, type InputConfiguration } from './input.js';
import { descriptionIdOf } from './error-description.test.support.js';

// Guard registration: the transform may prune the module-level `defineElement` side effect when the
// element is only referenced in erased type positions (the un-upgraded-element trap).
beforeAll(() => {
  if (!customElements.get('sb-input')) {
    customElements.define('sb-input', InputElement);
  }
});

function mount(config: Partial<InputConfiguration> = {}): InputElement {
  const el = document.createElement('sb-input') as InputElement;
  document.body.append(el);
  el.configuration = { label: 'Full name', ...config };
  return el;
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

  it('reflects the initial value and fires onInput with the new value on typing', () => {
    const onInput = vi.fn();
    const el = mount({ onInput, value: 'ada' });
    const input = inputOf(el);
    expect(input.value).toBe('ada');

    input.value = 'ada lovelace';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(onInput).toHaveBeenCalledWith('ada lovelace');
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

  it('keeps aria-invalid while invalid stays true across input events ', () => {
    const config = { errorMessage: 'x', invalid: true, label: 'Full name' };
    const el = mount(config);
    const control = inputOf(el);
    control.value = 'a';
    control.dispatchEvent(new Event('input', { bubbles: true }));
    el.configuration = { ...config };
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(el.hasAttribute('data-invalid')).toBe(true);

    // clearing invalid renders "false"
    el.configuration = { ...config, invalid: false };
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
    const el = mount({ class: 'h-20' });
    const input = inputOf(el);
    const cls = input.getAttribute('class') ?? '';
    expect(cls).toContain('h-20');
    expect(cls).not.toContain('h-10');
  });

  // Invalid state gets a second, non-color channel: border width (1px to 2px) alongside the color
  // swap, so the signal does not rely on color alone. tailwind-merge resolves the conflicting
  // `border` (from the shared base) vs `border-2` utility group deterministically to `border-2`,
  // verified directly here rather than assumed.
  it('thickens the border (border-2) in addition to the color swap when invalid', () => {
    const el = mount({ errorMessage: 'Name is required', invalid: true });
    const input = inputOf(el);
    const cls = input.getAttribute('class') ?? '';
    expect(cls).toContain('border-destructive');
    expect(cls).toContain('border-2');
  });

  // border-2/border-destructive alone is still color+width, both of which forced-colors
  // can flatten (width survives, but pairs with a same-width unselected/valid sibling in some
  // themes' `border-border-control`; color never survives). `border-style: dashed` is the added
  // channel that is never color-adjusted and never coincides with the valid state's implicit
  // `solid`.
  it('adds a forced-colors border-style channel (dashed) when invalid, absent when valid', () => {
    const invalidCls = inputOf(
      mount({ errorMessage: 'Name is required', invalid: true })
    ).getAttribute('class');
    const validCls = inputOf(mount({ invalid: false })).getAttribute('class');
    expect(invalidCls).toContain('forced-colors:border-dashed');
    expect(validCls).not.toContain('forced-colors:border-dashed');
    expect(invalidCls).not.toContain('forced-color-adjust');
  });

  it('stays at the default 1px border (no border-2) when valid', () => {
    const el = mount({ invalid: false });
    const input = inputOf(el);
    const cls = input.getAttribute('class') ?? '';
    expect(cls).toContain('border-border-control');
    expect(cls).not.toContain('border-2');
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

    it('drops the hint element (and its describedby entry) once hint is cleared', () => {
      const el = mount({ hint: 'Use your legal name' });
      el.configuration = { label: 'Full name' };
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
      const rejected: InputConfiguration['autocomplete'][] = [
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

    it('drops maxlength when a later config omits it', () => {
      const el = mount({ maxLength: 6 });
      el.configuration = { label: 'Full name' };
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

    // AC2: no `autofocus` config property (a page-load focus steal is a WCAG 3.2.1 / AT
    // disorientation hazard, and a bare attribute on a light-DOM host would not focus the inner
    // control anyway). What is provided is the inherited `HTMLElement.focus()` actually working:
    // the host delegates real focus to the native input, so a consumer that genuinely needs
    // programmatic focus (error-summary anchor, step transition) calls it at a moment it chooses.
    it('delegates host focus() to the inner native input', () => {
      const el = mount();
      el.focus();
      expect(document.activeElement).toBe(inputOf(el));
    });

    it('never emits an autofocus attribute on the host or the inner input', () => {
      const el = mount();
      expect(el.hasAttribute('autofocus')).toBe(false);
      expect(inputOf(el).hasAttribute('autofocus')).toBe(false);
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

// The other half of the contract. A text input's draft is the user's in-progress typing, so
// `FormAssociatedElement`'s default `configurationIdentity()` (always-equal) is correct here and
// must stay: reassigning `.configuration` re-renders without clobbering what was typed. The
// gallery's password-visibility toggle (`examples/gallery/src/sections/input.ts`) depends on this: it flips
// `type` and the addon's label on the same element while the typed value stays put. The
// state-shaped counterpart (checkbox/switch, which do rebuild on a pushed `checked`) lives in
// checkbox.a11y.test.ts / switch.a11y.test.ts.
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
    const filled = inputOf(mount({ value: 'Maya' }));
    expect(height(filled)).toBeLessThan(height(empty));
    expect(filled.hasAttribute('list')).toBe(false);
    filled.focus();
    expect([filled.selectionStart, filled.selectionEnd]).toEqual([4, 4]);
  });

  it('is built for a value and a type that come later, and not under the caret', () => {
    const el = mount();
    const input = inputOf(el);
    const empty = height(input);
    input.focus();
    el.configuration = { controlled: true, label: 'Full name', value: 'Maya' };
    expect(height(input)).toBe(empty);
    input.blur();
    el.configuration = { controlled: true, label: 'Full name', type: 'email', value: 'm@example' };
    expect(height(input)).toBeLessThan(empty);
  });
});

describe('InputElement — caller-pushed config preserves the typed draft', () => {
  it('reassigning .configuration with only `type` flipped keeps the live-typed value', () => {
    const el = mount({ type: 'password', value: '' });
    const input = inputOf(el);

    // The user types.
    input.value = 'hunter2';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.serializedFormValue).toBe('hunter2');

    // The visibility toggle re-renders the same element with a different `type` (and, as in the
    // gallery, a re-labelled action addon); the typed draft must survive.
    el.configuration = {
      label: 'Full name',
      suffixAddon: { content: html`<button type="button">Hide</button>`, kind: 'action' },
      type: 'text',
      value: '',
    };

    expect(inputOf(el).getAttribute('type')).toBe('text');
    expect(inputOf(el).value).toBe('hunter2');
    expect(el.serializedFormValue).toBe('hunter2');
  });

  it('the typed draft survives repeated reassignment (toggle on, then back off)', () => {
    const el = mount({ type: 'password', value: '' });
    const input = inputOf(el);
    input.value = 'correct horse';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    el.configuration = { label: 'Full name', type: 'text', value: '' };
    el.configuration = { label: 'Full name', type: 'password', value: '' };

    expect(inputOf(el).getAttribute('type')).toBe('password');
    expect(inputOf(el).value).toBe('correct horse');
  });
});

// The `controlled` opt-in. `controlled: true` makes `configuration.value` authoritative on every
// assignment, for a caller whose value has an external source of truth (a URL-derived search box:
// "Clear filters" and the browser Back button both have to be able to put text back into it). It is
// opt-in so the default, which protects the typed draft and which the gallery's password-visibility
// toggle depends on, holds for every consumer that omits the flag.
describe('InputElement — `controlled` makes configuration.value authoritative', () => {
  it('UNCONTROLLED (the default): a later configuration with a DIFFERENT value keeps the typed draft', () => {
    // The guard for the opt-in: a caller that omits `controlled` keeps the typed draft. Asserted
    // directly rather than inferred from today's call sites.
    const el = mount({ value: 'ada' });
    const input = inputOf(el);
    input.value = 'ada lovelace';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    // A caller re-renders and pushes a value that disagrees with what was typed. Without the flag
    // the draft still wins: this is in-progress user content, not caller state.
    el.configuration = { label: 'Full name', value: 'grace' };

    expect(inputOf(el).value).toBe('ada lovelace');
    expect(el.serializedFormValue).toBe('ada lovelace');
  });

  it('CONTROLLED: an external write replaces the displayed value AFTER the user has typed', () => {
    const el = mount({ controlled: true, value: 'ada' });
    const input = inputOf(el);
    input.value = 'ada lovelace';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(inputOf(el).value).toBe('ada lovelace');

    // The external write ("Clear filters", a Back navigation): the displayed value must follow it.
    el.configuration = { controlled: true, label: 'Full name', value: '' };

    expect(inputOf(el).value).toBe('');
    expect(el.serializedFormValue).toBe('');

    // And a subsequent external write to a non-empty value lands too.
    el.configuration = { controlled: true, label: 'Full name', value: 'grace' };
    expect(inputOf(el).value).toBe('grace');
  });

  it('CONTROLLED: the same value echoed back does not clobber an in-progress draft', () => {
    // The debounce-tolerance property. A controlled host typically round-trips the value through
    // its own state, so it re-pushes the previous value while later keystrokes are still arriving.
    // An unchanged value is the same identity, so that echo takes the in-place path.
    const el = mount({ controlled: true, value: 'ada' });
    const input = inputOf(el);
    input.value = 'ada lovelace';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    el.configuration = { controlled: true, label: 'Full name', placeholder: 'who?', value: 'ada' };

    expect(inputOf(el).value).toBe('ada lovelace');
    expect(inputOf(el).getAttribute('placeholder')).toBe('who?');
  });

  it('flipping uncontrolled -> controlled with NO `value` resets the draft (the identity never collapses into the uncontrolled sentinel)', () => {
    // The edge the composite's fixed leading segment exists for. A bare-`value` identity would
    // return `undefined` here, indistinguishable from the uncontrolled sentinel, so the flip
    // would compare equal, take the fast path, and silently ignore the caller's assertion of
    // control. `controlled|` is never `undefined`, so the flip always rebuilds.
    const el = mount({ value: 'ada' });
    const input = inputOf(el);
    input.value = 'ada lovelace';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    el.configuration = { controlled: true, label: 'Full name' };

    expect(inputOf(el).value).toBe('');
  });

  it('flipping controlled -> uncontrolled rebuilds once, then preserves the draft again', () => {
    const el = mount({ controlled: true, value: 'ada' });

    // The flip itself crosses an identity boundary, so it rebuilds from the new configuration.
    el.configuration = { label: 'Full name', value: 'grace' };
    expect(inputOf(el).value).toBe('grace');

    // From here the default is back in force: typing wins over a disagreeing pushed value.
    const input = inputOf(el);
    input.value = 'grace hopper';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    el.configuration = { label: 'Full name', value: 'ada' };
    expect(inputOf(el).value).toBe('grace hopper');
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
    expect(label.className).toContain('sr-only');
    // Still a real, associated, non-empty label.
    expect(label.textContent?.trim()).toBe('Search tasks');
    expect(label.getAttribute('for')).toBe(input.id);
    expect(label.hasAttribute('hidden')).toBe(false);
  });

  it('leaves the visible-label default untouched when omitted', () => {
    const label = mount({ label: 'Full name' }).querySelector('label')!;
    expect(label.className).toBe('text-sm font-semibold text-app-fg');
    expect(label.className).not.toContain('sr-only');
  });

  it('honours hideLabel on the ADDON path too, not just the bare-input path', () => {
    const el = mount({
      hideLabel: true,
      label: 'Search tasks',
      prefixAddon: { content: html`<span>@</span>`, kind: 'icon' },
    });
    const label = el.querySelector('label')!;
    expect(label.className).toContain('sr-only');
    expect(label.getAttribute('for')).toBe(inputOf(el).id);
  });

  it('toggles back to the visible label when hideLabel is cleared on a live element', () => {
    const el = mount({ hideLabel: true, label: 'Search tasks' });
    el.configuration = { label: 'Search tasks' };
    expect(el.querySelector('label')!.className).not.toContain('sr-only');
  });
});

describe('native form reset', () => {
  // jsdom resets the inner light-DOM control natively on `form.reset()` but never invokes the
  // `formResetCallback` of a form-associated custom element. A real browser runs the native reset of
  // every control first and the queued callback after (custom-element reactions flush when `reset()`
  // returns), so each case calls `form.reset()` (the native DOM mutation) and then the callback.
  const nativeReset = (form: HTMLFormElement, el: InputElement): void => {
    form.reset();
    el.formResetCallback();
  };
  const mountInForm = (config: Partial<InputConfiguration>): [HTMLFormElement, InputElement] => {
    const form = document.createElement('form');
    document.body.append(form);
    const el = document.createElement('sb-input') as InputElement;
    form.append(el);
    el.configuration = { label: 'Name', name: 'name', ...config };
    return [form, el];
  };
  const type = (input: HTMLInputElement, value: string): void => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it.each(['text', 'password'] as const)(
    'keeps an untouched seeded %s value in the DOM and in FormData ',
    (kind) => {
      const [form, el] = mountInForm({ type: kind, value: 'seed' });
      const input = inputOf(el);
      expect(input.value).toBe('seed');

      nativeReset(form, el);

      expect(input.value).toBe('seed');
      expect(new FormData(form).get('name')).toBe('seed');
      expect(el.serializedFormValue).toBe('seed');
    }
  );

  it.each(['text', 'password'] as const)(
    'restores the seed after typing a different %s value and back to the seed ',
    (kind) => {
      const [form, el] = mountInForm({ type: kind, value: 'seed' });
      const input = inputOf(el);

      type(input, 'edited');
      type(input, 'seed');
      nativeReset(form, el);

      expect(input.value).toBe('seed');
      expect(new FormData(form).get('name')).toBe('seed');
    }
  );

  it.each(['text', 'password'] as const)(
    'restores the seed over an edited %s value that differs from the baseline ',
    (kind) => {
      const [form, el] = mountInForm({ type: kind, value: 'seed' });
      const input = inputOf(el);

      type(input, 'edited');
      nativeReset(form, el);

      expect(input.value).toBe('seed');
      expect(new FormData(form).get('name')).toBe('seed');
      expect(el.serializedFormValue).toBe('seed');
    }
  );

  it('keeps an empty-seeded field empty after reset', () => {
    const [form, el] = mountInForm({});
    const input = inputOf(el);

    type(input, 'typed');
    nativeReset(form, el);

    expect(input.value).toBe('');
    expect(new FormData(form).get('name')).toBe('');
  });

  it('resets to the latest controlled baseline, not a stale seed', () => {
    const [form, el] = mountInForm({ controlled: true, value: 'one' });
    const input = inputOf(el);
    el.configuration = { controlled: true, label: 'Name', name: 'name', value: 'two' };
    expect(input.value).toBe('two');

    nativeReset(form, el);

    expect(input.value).toBe('two');
    expect(new FormData(form).get('name')).toBe('two');
  });
});

// The workaround for #467 sets `list="none"` on the inner field and removes it again. A `list` the
// app put there is the app's: it must survive every render that would otherwise run the workaround.
describe('InputElement — the list attribute the workaround touches', () => {
  // The workaround's own set/remove is invisible once it finishes, so the test records the `list`
  // mutations of the field.
  it('applies the workaround to a filled field without a list: set to none, then removed', () => {
    const el = mount();
    const input = inputOf(el);
    const observer = new MutationObserver(() => {});
    observer.observe(input, { attributeFilter: ['list'], attributes: true });
    el.configuration = { controlled: true, label: 'Full name', value: 'Maya' };
    const records = observer.takeRecords();
    observer.disconnect();
    expect(records.length).toBe(2);
    expect(input.hasAttribute('list')).toBe(false);
  });

  it('keeps a list the app set on the field before a render that would apply the workaround', () => {
    const el = mount({ value: 'Maya' });
    const input = inputOf(el);
    input.setAttribute('list', 'app-options');
    const observer = new MutationObserver(() => {});
    observer.observe(input, { attributeFilter: ['list'], attributes: true });
    el.configuration = { controlled: true, label: 'Full name', type: 'email', value: 'Maya' };
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
    expect(input.getAttribute('list')).toBe('app-options');
  });

  it('keeps a list the app set after the first focus and blur, through a later re-render', () => {
    const el = mount({ value: 'Maya' });
    const input = inputOf(el);
    input.focus();
    input.setAttribute('list', 'app-options');
    input.blur();
    el.configuration = { controlled: true, label: 'Full name', type: 'email', value: 'Maya' };
    expect(input.getAttribute('list')).toBe('app-options');
  });
});
