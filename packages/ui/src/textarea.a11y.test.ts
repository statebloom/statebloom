import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TextareaElement, type TextareaConfiguration } from './textarea.js';
import { descriptionIdOf } from './error-description.test.support.js';

// Guard registration: the transform may prune the module-level `defineElement` side effect when
// the element is only referenced in erased type positions (the un-upgraded-element trap;
// same guard `input.a11y.test.ts` uses).
beforeAll(() => {
  if (!customElements.get('sb-textarea')) {
    customElements.define('sb-textarea', TextareaElement);
  }
});

function mount(config: Partial<TextareaConfiguration> = {}): TextareaElement {
  const el = document.createElement('sb-textarea') as TextareaElement;
  document.body.append(el);
  el.configuration = { label: 'Description', ...config };
  return el;
}

const textareaOf = (el: TextareaElement): HTMLTextAreaElement => el.querySelector('textarea')!;

afterEach(() => {
  document.body.replaceChildren();
});

describe('TextareaElement a11y', () => {
  it('renders a <label> programmatically associated with the <textarea>, with the correct accessible name', () => {
    const el = mount({ label: 'Project description' });
    const label = el.querySelector('label')!;
    const textarea = textareaOf(el);
    expect(label.textContent?.trim()).toBe('Project description');
    expect(label.getAttribute('for')).toBe(textarea.id);
    expect(textarea.id).not.toBe('');
    // Accessible name resolves through the <label for>, same association `input.ts` relies on.
    expect(textarea.getAttribute('aria-label')).toBeNull();
  });

  it('reflects the initial value and fires onInput with the new value on typing', () => {
    const onInput = vi.fn();
    const el = mount({ onInput, value: 'initial text' });
    const textarea = textareaOf(el);
    expect(textarea.value).toBe('initial text');

    textarea.value = 'initial text, extended';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect(onInput).toHaveBeenCalledWith('initial text, extended');
  });

  // The same `aria-describedby` composition as input.ts.
  describe('aria-describedby composition', () => {
    it('omits aria-describedby entirely (not an empty string) with neither hint nor error', () => {
      const el = mount();
      expect(textareaOf(el).hasAttribute('aria-describedby')).toBe(false);
    });

    it('wires hint-only through aria-describedby', () => {
      const el = mount({ hint: 'Markdown is supported' });
      const textarea = textareaOf(el);
      const hint = el.querySelector('p:not([role="alert"])');
      expect(hint?.textContent?.trim()).toBe('Markdown is supported');
      expect(textarea.getAttribute('aria-describedby')).toBe(hint?.id);
    });

    it('wires error-only through aria-describedby when invalid', () => {
      const el = mount({ errorMessage: 'Description is required', invalid: true });
      const textarea = textareaOf(el);
      const error = el.querySelector('[role="alert"]')!;
      expect(error.textContent?.trim()).toBe('Description is required');
      expect(textarea.getAttribute('aria-describedby')).toBe(descriptionIdOf(error));
    });

    it('composes hint + error together, hint id first, when both are present', () => {
      const el = mount({
        errorMessage: 'Description is required',
        hint: 'Markdown is supported',
        invalid: true,
      });
      const textarea = textareaOf(el);
      const hint = el.querySelector('p:not([role="alert"])')!;
      const error = el.querySelector('[role="alert"]')!;
      expect(textarea.getAttribute('aria-describedby')).toBe(
        `${hint.id} ${descriptionIdOf(error)}`
      );
    });

    it('drops the error id (error-only case unaffected by absent hint) once invalid clears', () => {
      const el = mount({ errorMessage: 'unused', invalid: true });
      el.configuration = { errorMessage: 'unused', invalid: false, label: 'Description' };
      expect(textareaOf(el).hasAttribute('aria-describedby')).toBe(false);
    });
  });

  describe('validity channels (ADR-0008)', () => {
    it('exposes validity on BOTH channels: aria-invalid (a11y) and data-invalid (styling seam) together', () => {
      const el = mount({ errorMessage: 'Description is required', invalid: true });
      const textarea = textareaOf(el);
      expect(textarea.getAttribute('aria-invalid')).toBe('true');
      expect(el.hasAttribute('data-invalid')).toBe(true);
      expect(el.getAttribute('data-invalid')).toBe('');
    });

    it('keeps aria-invalid while invalid stays true across input events ', () => {
      const config = { errorMessage: 'x', invalid: true, label: 'Description' };
      const el = mount(config);
      const control = textareaOf(el);
      control.value = 'a';
      control.dispatchEvent(new Event('input', { bubbles: true }));
      el.configuration = { ...config };
      expect(control.getAttribute('aria-invalid')).toBe('true');
      expect(el.hasAttribute('data-invalid')).toBe(true);

      // clearing invalid renders "false"
      el.configuration = { ...config, invalid: false };
      expect(control.getAttribute('aria-invalid')).toBe('false');
    });

    it('drops data-invalid (absent, not "false") when valid', () => {
      const el = mount({ invalid: false });
      const textarea = textareaOf(el);
      expect(el.hasAttribute('data-invalid')).toBe(false);
      expect(textarea.getAttribute('aria-invalid')).toBe('false');
    });

    // A color-only invalid signal collapses under forced-colors mode, so a border-style change must
    // accompany the color/width change.
    it('adds a forced-colors border-style channel (dashed) when invalid, absent when valid', () => {
      const invalidCls = textareaOf(
        mount({ errorMessage: 'Description is required', invalid: true })
      ).getAttribute('class');
      const validCls = textareaOf(mount({ invalid: false })).getAttribute('class');
      expect(invalidCls).toContain('border-destructive');
      expect(invalidCls).toContain('border-2');
      expect(invalidCls).toContain('forced-colors:border-dashed');
      expect(validCls).not.toContain('forced-colors:border-dashed');
    });
  });

  it('reflects required and disabled onto the native textarea via the native attribute (a native control)', () => {
    const el = mount({ disabled: true, required: true });
    const textarea = textareaOf(el);
    expect(textarea.required).toBe(true);
    expect(textarea.disabled).toBe(true);
    // Native `disabled`, never `aria-disabled`: the `aria-disabled` rule covers role-based/non-native
    // controls only.
    expect(textarea.hasAttribute('aria-disabled')).toBe(false);
  });

  it('forwards rows to the native rows attribute/IDL property', () => {
    const el = mount({ rows: 8 });
    const textarea = textareaOf(el);
    expect(textarea.getAttribute('rows')).toBe('8');
    expect(textarea.rows).toBe(8);
  });

  it('forwards maxLength to the native maxlength attribute, and omits it when unset', () => {
    const textarea = textareaOf(mount({ maxLength: 20_000 }));
    expect(textarea.getAttribute('maxlength')).toBe('20000');
    expect(textarea.maxLength).toBe(20_000);
    expect(textareaOf(mount()).hasAttribute('maxlength')).toBe(false);
  });

  it('is keyboard-focusable (real focus lands on the native textarea)', () => {
    const el = mount();
    const textarea = textareaOf(el);
    textarea.focus();
    expect(document.activeElement).toBe(textarea);
  });

  it('delegates host focus() to the inner native textarea', () => {
    const el = mount();
    el.focus();
    expect(document.activeElement).toBe(textareaOf(el));
  });

  // The override contract: `class` is merged last via `cn`/tailwind-merge, so a conflicting
  // consumer utility deterministically beats the primitive default.
  it('lets a conflicting consumer class deterministically win the primitive default', () => {
    const el = mount({ class: 'resize-none' });
    const textarea = textareaOf(el);
    const cls = textarea.getAttribute('class') ?? '';
    expect(cls).toContain('resize-none');
    expect(cls).not.toContain('resize-y');
  });

  // SC 1.4.12: unlike `input.ts`'s deliberate fixed `h-10` (a native `<input>` never wraps), a
  // `<textarea>` exists to wrap multi-line content, so it must never carry a fixed height class that
  // could clip that content.
  it('never sizes the control with a fixed h-* class', () => {
    const el = mount();
    const cls = textareaOf(el).getAttribute('class') ?? '';
    expect(cls).not.toMatch(/(?:^|\s)h-\d/);
    expect(cls).toMatch(/(?:^|\s)min-h-/);
  });

  it('is full width with no fixed width class (SC 1.4.10 reflow)', () => {
    const el = mount();
    const cls = textareaOf(el).getAttribute('class') ?? '';
    expect(cls).toContain('w-full');
  });
});

// The `controlled` opt-in, shared with `input.ts`. `controlled: true` makes `configuration.value`
// authoritative on every assignment, for a caller whose value has an external source of truth (an
// async-loaded description, or a draft rebuilt from a caller-owned array that reorders entries out
// from under an index-positional control). It is opt-in so the default, which protects the typed
// draft, holds for every consumer that omits the flag.
describe('TextareaElement — `controlled` makes configuration.value authoritative', () => {
  it('UNCONTROLLED (the default): a later configuration with a DIFFERENT value keeps the typed draft', () => {
    // The guard for the opt-in: a caller that omits `controlled` keeps the typed draft. Asserted
    // directly rather than inferred from today's call sites.
    const el = mount({ value: 'first draft' });
    const textarea = textareaOf(el);
    textarea.value = 'first draft, extended';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    // A caller re-renders and pushes a value that disagrees with what was typed. Without the flag
    // the draft still wins: this is in-progress user content, not caller state.
    el.configuration = { label: 'Description', value: 'server value' };

    expect(textareaOf(el).value).toBe('first draft, extended');
    expect(el.serializedFormValue).toBe('first draft, extended');
  });

  it('CONTROLLED: an external write replaces the displayed value AFTER the user has typed', () => {
    const el = mount({ controlled: true, value: 'loaded from server' });
    const textarea = textareaOf(el);
    textarea.value = 'typed over the loaded value';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect(textareaOf(el).value).toBe('typed over the loaded value');

    // The external write (an async re-seed, a reorder): the displayed value must follow it.
    el.configuration = { controlled: true, label: 'Description', value: '' };

    expect(textareaOf(el).value).toBe('');
    expect(el.serializedFormValue).toBe('');

    // And a subsequent external write to a non-empty value lands too.
    el.configuration = { controlled: true, label: 'Description', value: 'a later server value' };
    expect(textareaOf(el).value).toBe('a later server value');
  });

  it('CONTROLLED: the same value echoed back does not clobber an in-progress draft', () => {
    // The debounce-tolerance property. A controlled host typically round-trips the value through
    // its own state, so it re-pushes the previous value while later keystrokes are still arriving.
    // An unchanged value is the same identity, so that echo takes the in-place path.
    const el = mount({ controlled: true, value: 'ada' });
    const textarea = textareaOf(el);
    textarea.value = 'ada lovelace';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    el.configuration = {
      controlled: true,
      label: 'Description',
      placeholder: 'who?',
      value: 'ada',
    };

    expect(textareaOf(el).value).toBe('ada lovelace');
    expect(textareaOf(el).getAttribute('placeholder')).toBe('who?');
  });

  it('flipping uncontrolled -> controlled with NO `value` resets the draft (the identity never collapses into the uncontrolled sentinel)', () => {
    // The edge the composite's fixed leading segment exists for. A bare-`value` identity would
    // return `undefined` here, indistinguishable from the uncontrolled sentinel, so the flip
    // would compare equal, take the fast path, and silently ignore the caller's assertion of
    // control. `controlled|` is never `undefined`, so the flip always rebuilds.
    const el = mount({ value: 'ada' });
    const textarea = textareaOf(el);
    textarea.value = 'ada lovelace';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    el.configuration = { controlled: true, label: 'Description' };

    expect(textareaOf(el).value).toBe('');
  });

  it('flipping controlled -> uncontrolled rebuilds once, then preserves the draft again', () => {
    const el = mount({ controlled: true, value: 'ada' });

    // The flip itself crosses an identity boundary, so it rebuilds from the new configuration.
    el.configuration = { label: 'Description', value: 'grace' };
    expect(textareaOf(el).value).toBe('grace');

    // From here the default is back in force: typing wins over a disagreeing pushed value.
    const textarea = textareaOf(el);
    textarea.value = 'grace hopper';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    el.configuration = { label: 'Description', value: 'ada' };
    expect(textareaOf(el).value).toBe('grace hopper');
  });
});

// `hideLabel`, mirrored from `input.ts`. The label must stay in the accessibility tree: visually
// hidden, never `hidden`/`display: none`.
describe('TextareaElement — hideLabel', () => {
  it('visually hides the label while keeping it associated and in the accessibility tree', () => {
    const el = mount({ hideLabel: true, label: 'Compose a comment' });
    const label = el.querySelector('label')!;
    const textarea = textareaOf(el);
    expect(label.className).toContain('sr-only');
    // Still a real, associated, non-empty label.
    expect(label.textContent?.trim()).toBe('Compose a comment');
    expect(label.getAttribute('for')).toBe(textarea.id);
    expect(label.hasAttribute('hidden')).toBe(false);
  });

  it('leaves the visible-label default untouched when omitted', () => {
    const label = mount({ label: 'Description' }).querySelector('label')!;
    expect(label.className).toBe('text-sm font-semibold text-app-fg');
    expect(label.className).not.toContain('sr-only');
  });

  it('toggles back to the visible label when hideLabel is cleared on a live element', () => {
    const el = mount({ hideLabel: true, label: 'Compose a comment' });
    el.configuration = { label: 'Compose a comment' };
    expect(el.querySelector('label')!.className).not.toContain('sr-only');
  });
});

describe('native form reset', () => {
  // jsdom resets the inner light-DOM control natively on `form.reset()` but never invokes the
  // `formResetCallback` of a form-associated custom element. A real browser runs the native reset of
  // every control first and the queued callback after (custom-element reactions flush when `reset()`
  // returns), so each case calls `form.reset()` (the native DOM mutation) and then the callback.
  const nativeReset = (form: HTMLFormElement, el: TextareaElement): void => {
    form.reset();
    el.formResetCallback();
  };
  const mountInForm = (
    config: Partial<TextareaConfiguration>
  ): [HTMLFormElement, TextareaElement] => {
    const form = document.createElement('form');
    document.body.append(form);
    const el = document.createElement('sb-textarea') as TextareaElement;
    form.append(el);
    el.configuration = { label: 'Notes', name: 'notes', ...config };
    return [form, el];
  };
  const type = (textarea: HTMLTextAreaElement, value: string): void => {
    textarea.value = value;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('keeps an untouched seeded value in the DOM and in FormData ', () => {
    const [form, el] = mountInForm({ value: 'seed' });
    const textarea = textareaOf(el);
    expect(textarea.value).toBe('seed');

    nativeReset(form, el);

    expect(textarea.value).toBe('seed');
    expect(new FormData(form).get('notes')).toBe('seed');
    expect(el.serializedFormValue).toBe('seed');
  });

  it('restores the seed after typing a different value and back to the seed ', () => {
    const [form, el] = mountInForm({ value: 'seed' });
    const textarea = textareaOf(el);

    type(textarea, 'edited');
    type(textarea, 'seed');
    nativeReset(form, el);

    expect(textarea.value).toBe('seed');
    expect(new FormData(form).get('notes')).toBe('seed');
  });

  it('restores the seed over an edited value that differs from the baseline ', () => {
    const [form, el] = mountInForm({ value: 'seed' });
    const textarea = textareaOf(el);

    type(textarea, 'edited');
    nativeReset(form, el);

    expect(textarea.value).toBe('seed');
    expect(new FormData(form).get('notes')).toBe('seed');
  });

  it('keeps an empty-seeded field empty after reset', () => {
    const [form, el] = mountInForm({});
    const textarea = textareaOf(el);

    type(textarea, 'typed');
    nativeReset(form, el);

    expect(textarea.value).toBe('');
    expect(new FormData(form).get('notes')).toBe('');
  });

  it('resets to the latest controlled baseline, not a stale seed', () => {
    const [form, el] = mountInForm({ controlled: true, value: 'one' });
    const textarea = textareaOf(el);
    el.configuration = { controlled: true, label: 'Notes', name: 'notes', value: 'two' };
    expect(textarea.value).toBe('two');

    nativeReset(form, el);

    expect(textarea.value).toBe('two');
    expect(new FormData(form).get('notes')).toBe('two');
  });
});
