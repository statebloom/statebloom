import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineTextarea, type TextareaElement } from './textarea.js';
import { descriptionIdOf } from './error-description.test.support.js';

beforeAll(() => defineTextarea());

function mount(options: Partial<TextareaElement> = {}): TextareaElement {
  const el = Object.assign(document.createElement('sb-textarea'), {
    label: 'Description',
    ...options,
  });
  document.body.append(el);
  return el;
}

/** Set `options` on a mounted element and wait for the render. */
async function update(el: TextareaElement, options: Partial<TextareaElement>): Promise<void> {
  await Object.assign(el, options).updateComplete;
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

  it('shows the default value and reports typing with the new value', () => {
    const el = mount({ defaultValue: 'initial text' });
    const textarea = textareaOf(el);
    expect(textarea.value).toBe('initial text');
    const heard: string[] = [];
    el.addEventListener('input', () => heard.push(el.value));

    textarea.value = 'initial text, extended';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect(heard).toEqual(['initial text, extended']);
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

    it('drops the error id (error-only case unaffected by absent hint) once invalid clears', async () => {
      const el = mount({ errorMessage: 'unused', invalid: true });
      await update(el, { invalid: false });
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

    it('keeps aria-invalid while invalid stays true across input events ', async () => {
      const el = mount({ errorMessage: 'x', invalid: true });
      const control = textareaOf(el);
      control.value = 'a';
      control.dispatchEvent(new Event('input', { bubbles: true }));
      await el.updateComplete;
      expect(control.getAttribute('aria-invalid')).toBe('true');
      expect(el.hasAttribute('data-invalid')).toBe(true);

      // clearing invalid renders "false"
      await update(el, { invalid: false });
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
      expect(invalidCls).toContain('sb:border-destructive');
      expect(invalidCls).toContain('sb:border-2');
      expect(invalidCls).toContain('sb:forced-colors:border-dashed');
      expect(validCls).not.toContain('sb:forced-colors:border-dashed');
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
    const el = mount({ rootClass: 'resize-none' });
    const textarea = textareaOf(el);
    const cls = textarea.getAttribute('class') ?? '';
    expect(cls).toContain('resize-none');
    expect(cls).not.toContain('sb:resize-y');
  });

  // SC 1.4.12: unlike `input.ts`'s deliberate fixed `h-10` (a native `<input>` never wraps), a
  // `<textarea>` exists to wrap multi-line content, so it must never carry a fixed height class that
  // could clip that content.
  it('never sizes the control with a fixed h-* class', () => {
    const el = mount();
    const cls = textareaOf(el).getAttribute('class') ?? '';
    expect(cls).not.toMatch(/(?:^|\s)(?:sb:)?h-\d/);
    expect(cls).toMatch(/(?:^|\s)(?:sb:)?min-h-/);
  });

  it('is full width with no fixed width class (SC 1.4.10 reflow)', () => {
    const el = mount();
    const cls = textareaOf(el).getAttribute('class') ?? '';
    expect(cls).toContain('sb:w-full');
  });
});

// Two bindings (ADR-0041 §3): `defaultValue` starts the field and leaves typing alone, `value` drives it.
describe('TextareaElement — value and defaultValue', () => {
  it('a new default leaves typing alone, a written value replaces it, both in the same call', async () => {
    const el = mount({ defaultValue: 'first draft' });
    const textarea = textareaOf(el);
    textarea.value = 'first draft, extended';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    el.defaultValue = 'server value';
    await update(el, { placeholder: 'who?' });
    expect(textarea.value).toBe('first draft, extended');
    expect(textarea.placeholder).toBe('who?');

    el.value = '';
    expect(textarea.value).toBe('');
    el.value = 'a later server value';
    expect(textarea.value).toBe('a later server value');
  });
});

// `hideLabel`, mirrored from `input.ts`. The label must stay in the accessibility tree: visually
// hidden, never `hidden`/`display: none`.
describe('TextareaElement — hideLabel', () => {
  it('visually hides the label while keeping it associated and in the accessibility tree', () => {
    const el = mount({ hideLabel: true, label: 'Compose a comment' });
    const label = el.querySelector('label')!;
    const textarea = textareaOf(el);
    expect(label.className).toContain('sb:sr-only');
    // Still a real, associated, non-empty label.
    expect(label.textContent?.trim()).toBe('Compose a comment');
    expect(label.getAttribute('for')).toBe(textarea.id);
    expect(label.hasAttribute('hidden')).toBe(false);
  });

  it('leaves the visible-label default untouched when omitted', () => {
    const label = mount({ label: 'Description' }).querySelector('label')!;
    expect(label.className).toBe('sb:text-sm sb:font-semibold sb:text-app-fg');
    expect(label.className).not.toContain('sb:sr-only');
  });

  it('toggles back to the visible label when hideLabel is cleared on a live element', async () => {
    const el = mount({ hideLabel: true, label: 'Compose a comment' });
    await update(el, { hideLabel: false });
    expect(el.querySelector('label')!.className).not.toContain('sb:sr-only');
  });
});

describe('native form reset', () => {
  const mountInForm = (options: Partial<TextareaElement>): [HTMLFormElement, TextareaElement] => {
    const form = document.createElement('form');
    document.body.append(form);
    const el = mount({ name: 'notes', ...options });
    form.append(el);
    return [form, el];
  };
  const type = (textarea: HTMLTextAreaElement, value: string): void => {
    textarea.value = value;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('keeps an untouched seeded value in the DOM and in FormData ', () => {
    const [form, el] = mountInForm({ defaultValue: 'seed' });
    const textarea = textareaOf(el);
    expect(textarea.value).toBe('seed');

    form.reset();

    expect(textarea.value).toBe('seed');
    expect(new FormData(form).get('notes')).toBe('seed');
    expect(el.value).toBe('seed');
  });

  it('restores the seed after typing a different value and back to the seed ', () => {
    const [form, el] = mountInForm({ defaultValue: 'seed' });
    const textarea = textareaOf(el);

    type(textarea, 'edited');
    type(textarea, 'seed');
    form.reset();

    expect(textarea.value).toBe('seed');
    expect(new FormData(form).get('notes')).toBe('seed');
  });

  it('restores the seed over an edited value that differs from the baseline ', () => {
    const [form, el] = mountInForm({ defaultValue: 'seed' });
    const textarea = textareaOf(el);

    type(textarea, 'edited');
    form.reset();

    expect(textarea.value).toBe('seed');
    expect(new FormData(form).get('notes')).toBe('seed');
  });

  it('keeps an empty-seeded field empty after reset', () => {
    const [form, el] = mountInForm({});
    const textarea = textareaOf(el);

    type(textarea, 'typed');
    form.reset();

    expect(textarea.value).toBe('');
    expect(new FormData(form).get('notes')).toBe('');
  });
});
