// The submit button shows the optional `submittingLabel` while a commit is in flight and falls back
// to `submitLabel` when it is not set. The tests follow `form-associated-element.a11y.test.ts`'s
// `:state(loading)` in-flight-submit test (same mount/flush/manual-resolve idiom) and drive
// `DeclarativeFormElement` directly, since the config alone is enough to exercise the button label.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  defineDeclarativeForm,
  DeclarativeFormElement,
  type DeclarativeFormConfiguration,
} from './declarative-form-element.js';
import type { FormSchemaResult } from '@statebloom/view/forms';
import { InputElement } from '../input.js';
import { ownState } from '../form.test.support.js';

/** The declarative form's draft shape, as much of it as these tests need. */
type DeclarativeDraftLike = Record<string, boolean | string | string[]>;

/** Let queued microtasks (the async `handleSubmit`) and the render settle. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function submit(form: HTMLFormElement): void {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

defineDeclarativeForm('sb-declarative-form-label-test');

interface NameDraft {
  name: string;
}

function mountForm(
  overrides: Partial<DeclarativeFormConfiguration<NameDraft>> = {}
): DeclarativeFormElement {
  const config: DeclarativeFormConfiguration<NameDraft> = {
    cancelLabel: 'Cancel',
    fields: [{ kind: 'input', label: 'Name', name: 'name' }],
    initialValues: { name: 'Ada' },
    onCancel: vi.fn(),
    onCommit: vi.fn(),
    parse: (draft): FormSchemaResult<NameDraft> => ({
      data: { name: String(draft.name) },
      success: true,
    }),
    submitLabel: 'Save',
    ...overrides,
  };
  const element = document.createElement(
    'sb-declarative-form-label-test'
  ) as DeclarativeFormElement;
  document.body.append(element);
  element.configuration = config as DeclarativeFormConfiguration;
  return element;
}

function submitButtonText(element: DeclarativeFormElement): string {
  return element.querySelector('button[type="submit"]')!.textContent!.trim();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('DeclarativeFormElement — submit button label while submitting', () => {
  it('shows submittingLabel while the commit is in flight, and submitLabel before/after', async () => {
    let resolveCommit: () => void = () => {};
    const onCommit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCommit = resolve;
        })
    );
    const element = mountForm({ onCommit, submittingLabel: 'Saving…' });

    expect(submitButtonText(element)).toBe('Save');

    submit(element.querySelector('form')!);
    await flush();
    expect(submitButtonText(element)).toBe('Saving…');

    resolveCommit();
    await flush();
    expect(submitButtonText(element)).toBe('Save');
  });

  it('falls back to submitLabel while submitting when submittingLabel is not configured', async () => {
    let resolveCommit: () => void = () => {};
    const onCommit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCommit = resolve;
        })
    );
    const element = mountForm({ onCommit });

    expect(submitButtonText(element)).toBe('Save');

    submit(element.querySelector('form')!);
    await flush();
    expect(submitButtonText(element)).toBe('Save');

    resolveCommit();
    await flush();
    expect(submitButtonText(element)).toBe('Save');
  });
});

describe('DeclarativeFormElement — live email validation (reward early, punish late)', () => {
  function mountEmailForm(): DeclarativeFormElement {
    const config: DeclarativeFormConfiguration = {
      cancelLabel: 'Cancel',
      fields: [
        { type: 'email', kind: 'input', label: 'Email', name: 'email' },
        { kind: 'input', label: 'Name', name: 'name' },
      ],
      initialValues: { email: '', name: '' },
      onCancel: vi.fn(),
      onCommit: vi.fn(),
      parse: (draft): FormSchemaResult<unknown> =>
        String(draft.email).includes('@')
          ? { data: draft, success: true }
          : { error: { issues: [{ message: 'invalid', path: ['email'] }] }, success: false },
      submitLabel: 'Save',
    };
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    document.body.append(element);
    element.configuration = config;
    return element;
  }

  const emailInput = (element: DeclarativeFormElement): HTMLInputElement =>
    element.querySelector<HTMLInputElement>('[name="email"] input')!;
  const type = (input: HTMLInputElement, value: string): void => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const blur = async (input: HTMLInputElement): Promise<void> => {
    input.dispatchEvent(new Event('focusout', { bubbles: true }));
    await flush();
  };

  it('an email input auto-opts-in: silent while typed, flagged on blur, cleared live once fixed', async () => {
    const element = mountEmailForm();

    type(emailInput(element), 'jane'); // malformed, but not blurred → no nagging
    expect(emailInput(element).getAttribute('aria-invalid')).toBe('false');

    await blur(emailInput(element)); // malformed on blur → flagged
    expect(emailInput(element).getAttribute('aria-invalid')).toBe('true');

    type(emailInput(element), 'jane@example.com'); // fixed → clears live, no re-blur needed
    await flush();
    expect(emailInput(element).getAttribute('aria-invalid')).toBe('false');
  });

  it('a non-email input stays submit-only (blur does not flag it)', async () => {
    const element = mountEmailForm();
    const name = element.querySelector<HTMLInputElement>('[name="name"] input')!;
    await blur(name);
    expect(name.getAttribute('aria-invalid')).toBe('false');
  });
});

// Native Constraint Validation mirroring (`:user-invalid`'s prerequisite). `aria-invalid` is
// touch-gated (the suite above); this pins that the same `applyValidityFromIssues` pass also mirrors
// onto each field's native `setCustomValidity`, so `validity.customError`/`:invalid` (and, in a real
// browser, `:user-invalid`) agree with `aria-invalid` at every step rather than one channel silently
// lagging the other. `setValidity`/`validationIssuesByField` stays the one source of truth; this
// only proves the native reflection tracks it.
describe('DeclarativeFormElement — native constraint validity mirrors aria-invalid', () => {
  // Deliberately plain `kind: 'input'` with no `type`, so the rendered `<input>` stays
  // `type="text"` and carries no native format constraint of its own (jsdom, like real browsers,
  // evaluates `type="email"`'s own format check independently of anything this file does, which
  // would confound "is `:invalid` true because of our setCustomValidity mirroring" with "is it true
  // because of the native email-format check"). `liveValidate: true` opts the field into the same
  // blur-then-live behavior `type: 'email'` gets automatically, without that confound.
  function mountLiveValidatedForm(): DeclarativeFormElement {
    const config: DeclarativeFormConfiguration = {
      cancelLabel: 'Cancel',
      fields: [{ kind: 'input', label: 'Value', liveValidate: true, name: 'value' }],
      initialValues: { value: 'bad' },
      onCancel: vi.fn(),
      onCommit: vi.fn(),
      parse: (draft): FormSchemaResult<unknown> =>
        draft.value === 'good'
          ? { data: draft, success: true }
          : { error: { issues: [{ message: '', path: ['value'] }] }, success: false },
      submitLabel: 'Save',
    };
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    document.body.append(element);
    element.configuration = config;
    return element;
  }

  const valueInput = (element: DeclarativeFormElement): HTMLInputElement =>
    element.querySelector<HTMLInputElement>('[name="value"] input')!;
  const type = (input: HTMLInputElement, value: string): void => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const blur = async (input: HTMLInputElement): Promise<void> => {
    input.dispatchEvent(new Event('focusout', { bubbles: true }));
    await flush();
  };

  it('a pristine field with an invalid value carries no native or aria invalid state', () => {
    const element = mountLiveValidatedForm();
    const input = valueInput(element);

    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(input.validity.customError).toBe(false);
    expect(input.matches(':invalid')).toBe(false);
  });

  it('mirrors the field message onto native constraint validity once blurred, matching aria-invalid', async () => {
    const element = mountLiveValidatedForm();
    const input = valueInput(element);

    await blur(input);

    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.validity.customError).toBe(true);
    expect(input.validationMessage).toBe('Value is not valid.');
    expect(input.matches(':invalid')).toBe(true);
  });

  it('clears native constraint validity once the field is fixed, matching aria-invalid', async () => {
    const element = mountLiveValidatedForm();
    const input = valueInput(element);
    await blur(input);

    type(input, 'good');
    await flush();

    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(input.validity.customError).toBe(false);
    expect(input.validationMessage).toBe('');
    expect(input.matches(':invalid')).toBe(false);
  });

  // The border paint for a field is decided by something other than an `invalid ? … : ''` ternary
  // recomputed in this file's JS. The two rendering paths express that differently, so one assertion
  // cannot cover both:
  //
  //   - The raw-rendered kinds (`select`, `number`) carry `formClasses.userInvalid` unconditionally
  //     and let the browser's own `:user-invalid` match decide. Asserted below on a `number` field.
  //   - The delegated kinds (`input`, `textarea`) hand the paint to the primitive, which is what
  //     §5k Rule 3 assigns it ("`invalid` … drives `aria-invalid`, the `data-invalid` styling seam,
  //     and the border treatment, which is the whole visual/assistive signal the primitive
  //     legitimately owns"). The `invalid` flag handed to the primitive is read from
  //     `validationIssuesByField`, the same map `applyValidityFromIssues` mirrors onto
  //     `setCustomValidity`, so the two channels cannot disagree. The native-constraint-validity
  //     suite above proves that half on the delegated path; the assertion below adds the primitive's
  //     `data-invalid` seam.
  it('leaves the raw-rendered kinds’ user-invalid utility static — the paint decision stays in CSS', () => {
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    document.body.append(element);
    element.configuration = {
      cancelLabel: 'Cancel',
      fields: [{ kind: 'number', label: 'Count', name: 'count' }],
      initialValues: { count: '' },
      onCancel: vi.fn(),
      onCommit: vi.fn(),
      parse: (): FormSchemaResult<unknown> => ({
        error: { issues: [{ message: 'invalid', path: ['count'] }] },
        success: false,
      }),
      submitLabel: 'Save',
    };
    const input = element.querySelector<HTMLInputElement>('input[name="count"]')!;

    // Present before any interaction (pristine) …
    expect(input.className).toContain('user-invalid:');
    submit(element.querySelector('form')!);
    // … and unchanged (not toggled in/out) once invalid: the browser's own :user-invalid match,
    // not a `invalid ? 'user-invalid:…' : ''` ternary, is what decides whether it paints.
    expect(input.className).toContain('user-invalid:');
  });

  it('drives the delegated kind’s paint from the same validity map, via the primitive’s data-invalid seam', async () => {
    const element = mountLiveValidatedForm();
    const input = valueInput(element);
    const host = element.querySelector('sb-input')!;

    expect(host.hasAttribute('data-invalid')).toBe(false);

    await blur(input);

    // One map, two reflections: the primitive's styling seam and the native constraint validity the
    // base mirrors onto the very same control.
    expect(host.hasAttribute('data-invalid')).toBe(true);
    expect(input.validity.customError).toBe(true);
  });
});

// Browser-assistance metadata on the declarative form's `input` fields. One subtlety worth pinning:
// this spec's `type` property is rendered as the input's `type=`, not as `inputmode=`, so a
// numeric keypad needs the separate `inputmode` property. The login verification-code field is the
// case that needs both halves: `type="text"` (accepts a leading zero, no spinner UI) with
// `inputmode="numeric"` (digit keypad on touch devices).
describe('DeclarativeFormElement — browser-assistance metadata', () => {
  function mountAssistanceForm(field: Record<string, unknown>): HTMLInputElement {
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    element.configuration = {
      cancelLabel: 'Cancel',
      fields: [{ kind: 'input', label: 'Field', name: 'value', ...field }],
      initialValues: { value: '' },
      onCancel: () => {},
      onCommit: vi.fn().mockResolvedValue(undefined),
      parse: (draft: DeclarativeDraftLike): FormSchemaResult<DeclarativeDraftLike> => ({
        data: draft,
        success: true,
      }),
      submitLabel: 'Submit',
    } as unknown as DeclarativeFormConfiguration;
    document.body.append(element);
    return element.querySelector<HTMLInputElement>('[name="value"] input')!;
  }

  it('forwards autocomplete to the rendered input', () => {
    expect(
      mountAssistanceForm({ autocomplete: 'one-time-code' }).getAttribute('autocomplete')
    ).toBe('one-time-code');
  });

  it('forwards autocomplete on textarea, select and number fields, and restores no secret', () => {
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    const onDraftChange = vi.fn();
    element.configuration = {
      cancelLabel: 'Cancel',
      fields: [
        { autocomplete: 'street-address', kind: 'textarea', label: 'Address', name: 'address' },
        {
          autocomplete: 'country',
          kind: 'select',
          label: 'Country',
          name: 'country',
          options: [
            { label: 'France', value: 'FR' },
            { label: 'Japan', value: 'JP' },
          ],
        },
        { autocomplete: 'bday-year', kind: 'number', label: 'Birth year', name: 'year' },
        { autocomplete: 'cc-csc', kind: 'number', label: 'Security code', name: 'csc' },
      ],
      initialValues: { address: '', country: 'FR', csc: '', year: '' },
      onCancel: () => {},
      onCommit: vi.fn(),
      onDraftChange,
      parse: (draft): FormSchemaResult<unknown> => ({ data: draft, success: true }),
      submitLabel: 'Submit',
    };
    document.body.append(element);
    const token = (selector: string): string | null =>
      element.querySelector(selector)!.getAttribute('autocomplete');
    expect(token('[name="address"] textarea')).toBe('street-address');
    expect(token('select[name="country"]')).toBe('country');
    expect(token('input[name="year"]')).toBe('bday-year');
    expect(token('input[name="csc"]')).toBe('cc-csc');

    element.formStateRestoreCallback(
      JSON.stringify({ address: 'x', country: 'JP', csc: '123', year: '1990' }),
      'restore'
    );
    expect(onDraftChange).toHaveBeenLastCalledWith({
      address: 'x',
      country: 'JP',
      csc: '',
      year: '1990',
    });
  });

  it('forwards inputmode to the rendered input, independently of `type`', () => {
    const input = mountAssistanceForm({ inputmode: 'numeric' });
    expect(input.getAttribute('inputmode')).toBe('numeric');
    // The digit keypad must not come at the cost of number-input semantics.
    expect(input.getAttribute('type')).toBe('text');
  });

  it('omits both attributes entirely when unset, rather than emitting empty ones', () => {
    const input = mountAssistanceForm({});
    expect(input.hasAttribute('autocomplete')).toBe(false);
    expect(input.hasAttribute('inputmode')).toBe(false);
  });

  it('renders type as the input type=', () => {
    expect(mountAssistanceForm({ type: 'email' }).getAttribute('type')).toBe('email');
  });
});

// The action row (Cancel/Submit) responds to its own form's `@container`, not the `sm:` viewport
// breakpoint, as `packages/ui/src/item.ts` does. Unlike `item.ts`, there is no self-query problem
// here: the `<form>` element is a natural ancestor between the host element and the action-row div,
// so the `<form>` can be the query container while staying a different element from the queried row.
describe('DeclarativeFormElement — action row responds to its own form container, not the viewport', () => {
  function actionRow(element: DeclarativeFormElement): HTMLElement {
    return element.querySelector('button[type="submit"]')!.parentElement as HTMLElement;
  }

  it('establishes container-type on the <form> via the `@container` utility', () => {
    const element = mountForm();
    const form = element.querySelector('form')!;
    expect(form.className).toContain('@container');
  });

  // Focus order must equal visual order (WCAG 2.4.3 / 1.3.2). A `*-reverse` flex direction
  // draws the last DOM child first, so Cancel (first in DOM, first in tab order) would sit below
  // Submit when the row stacks. Cancel precedes Submit in the DOM, and nothing may reverse it.
  it('keeps focus order equal to visual order: Cancel precedes Submit and no reverse direction', () => {
    const row = actionRow(mountForm());
    const buttons = [...row.querySelectorAll('button')];
    expect(buttons.map((b) => b.type)).toEqual(['button', 'submit']);
    expect(row.className).not.toMatch(/(?:^|[\s:])(?:flex-(?:row|col)-reverse|order-)/);
  });
});

// The two delegated field kinds. `kind: 'input'` and `kind: 'textarea'` render the `@statebloom/ui`
// `input`/`textarea` primitives rather than hand-rolled markup, which is why this composer lives
// outside `@statebloom/view` (design_system_authoring.md §5k Rule 1). These tests pin the delegation
// itself; the surrounding suites in this file and in the sibling `.a11y.test.ts` pin validation
// timing, per-field messages, and the describedby merge policy.
describe('DeclarativeFormElement — delegates input/textarea to the @statebloom/ui primitives', () => {
  function mountDelegatingForm(): DeclarativeFormElement {
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    document.body.append(element);
    element.configuration = {
      cancelLabel: 'Cancel',
      fields: [
        {
          autocomplete: 'email',
          inputmode: 'email',
          kind: 'input',
          label: 'Email',
          maxLength: 64,
          name: 'email',
          placeholder: 'you@example.com',
          testId: 'input.email',
          type: 'email',
        },
        { kind: 'textarea', label: 'Reason', name: 'reason', rows: 5, testId: 'input.reason' },
      ],
      initialValues: { email: 'ada@example.com', reason: 'because' },
      onCancel: vi.fn(),
      onCommit: vi.fn(),
      parse: (draft): FormSchemaResult<unknown> => ({ data: draft, success: true }),
      submitLabel: 'Save',
    };
    return element;
  }

  it('renders a <sb-input> for kind: "input", not a hand-rolled <input>', () => {
    const element = mountDelegatingForm();

    const host = element.querySelector('sb-input');
    expect(host).not.toBeNull();
    // The native control still exists: it is the primitive's own, nested inside the host.
    const native = element.querySelector<HTMLInputElement>('[name="email"] input')!;
    expect(native).not.toBeNull();
    expect(native.closest('sb-input')).toBe(host);
  });

  it('renders a <sb-textarea> for kind: "textarea", not a hand-rolled <textarea>', () => {
    const element = mountDelegatingForm();

    const host = element.querySelector('sb-textarea');
    expect(host).not.toBeNull();
    const native = element.querySelector<HTMLTextAreaElement>('[name="reason"] textarea')!;
    expect(native).not.toBeNull();
    expect(native.closest('sb-textarea')).toBe(host);
    // The composer defaults `rows` to 3 (the primitive would otherwise fall through to the browser
    // default of 2), and an explicit `rows` wins.
    expect(native.getAttribute('rows')).toBe('5');
  });

  it('forwards name, data-testid and the assistance metadata onto the inner native controls verbatim (§5k Rule 4)', () => {
    const element = mountDelegatingForm();

    const input = element.querySelector<HTMLInputElement>('[data-testid="input.email"]')!;
    expect(input.tagName.toLowerCase()).toBe('input');
    expect(input.closest('[name]')!.getAttribute('name')).toBe('email');
    expect(input.getAttribute('type')).toBe('email');
    expect(input.getAttribute('autocomplete')).toBe('email');
    expect(input.getAttribute('inputmode')).toBe('email');
    expect(input.getAttribute('maxlength')).toBe('64');
    expect(input.value).toBe('ada@example.com');

    const textarea = element.querySelector<HTMLTextAreaElement>('[data-testid="input.reason"]')!;
    expect(textarea.tagName.toLowerCase()).toBe('textarea');
    expect(textarea.closest('[name]')!.getAttribute('name')).toBe('reason');
    expect(textarea.value).toBe('because');
  });

  it('gives the primitive its own <label>, and does not wrap it in a second one (§5k Rule 4)', () => {
    const element = mountDelegatingForm();

    const input = element.querySelector<HTMLInputElement>('[name="email"] input')!;
    const host = element.querySelector('sb-input')!;
    const label = host.querySelector('label')!;
    expect(label.getAttribute('for')).toBe(input.getAttribute('id'));
    expect(label.textContent?.trim()).toBe('Email');
    // Exactly one label for this field: the primitive's. The composer adds no `<label for>` wrapper
    // for delegated kinds, because the primitive refuses caller-chosen ids by design.
    expect(element.querySelectorAll('label').length).toBe(2); // one per delegated field
  });

  it('never passes errorMessage into the primitive, so the form keeps exactly one announcer (§5k Rule 3)', async () => {
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    document.body.append(element);
    element.configuration = {
      cancelLabel: 'Cancel',
      fields: [
        { kind: 'input', label: 'Email', name: 'email' },
        { kind: 'textarea', label: 'Reason', name: 'reason' },
      ],
      initialValues: { email: '', reason: '' },
      onCancel: vi.fn(),
      onCommit: vi.fn(),
      parse: (): FormSchemaResult<unknown> => ({
        error: {
          issues: [
            { message: '', path: ['email'] },
            { message: '', path: ['reason'] },
          ],
        },
        success: false,
      }),
      submitLabel: 'Save',
    };

    submit(element.querySelector('form')!);
    await flush();

    // Both fields are invalid, so both carry the composer's own inline slot …
    expect(
      element.querySelector('[id^="declarative-form-"][id$="-email-error"]')?.textContent?.trim()
    ).toBe('Email is not valid.');
    expect(
      element.querySelector('[id^="declarative-form-"][id$="-reason-error"]')?.textContent?.trim()
    ).toBe('Reason is not valid.');
    // … and the form-level summary is still the only live region.
    expect(element.querySelectorAll('[role="alert"]')).toHaveLength(1);
    // The primitive's own invalid signal is on, driven by `invalid` alone.
    expect(element.querySelector('sb-input')!.hasAttribute('data-invalid')).toBe(true);
    expect(element.querySelector('sb-textarea')!.hasAttribute('data-invalid')).toBe(true);
  });

  it('propagates a form reset into each nested primitive (§5k Rule 2 — there is no implicit path)', () => {
    const element = mountDelegatingForm();
    const input = element.querySelector<HTMLInputElement>('[name="email"] input')!;
    const textarea = element.querySelector<HTMLTextAreaElement>('[name="reason"] textarea')!;

    input.value = 'typed@example.com';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.value = 'typed reason';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect(input.value).toBe('typed@example.com');
    expect(textarea.value).toBe('typed reason');

    element
      .querySelector('form')!
      .dispatchEvent(new Event('reset', { bubbles: true, cancelable: true }));

    expect(input.value).toBe('ada@example.com');
    expect(textarea.value).toBe('because');
  });

  it('routes the nested primitive’s edits into the composer draft, which stays authoritative', async () => {
    const onCommit = vi.fn().mockResolvedValue(undefined);
    const configured = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    document.body.append(configured);
    configured.configuration = {
      cancelLabel: 'Cancel',
      fields: [{ kind: 'input', label: 'Email', name: 'email' }],
      initialValues: { email: '' },
      onCancel: vi.fn(),
      onCommit,
      parse: (draft): FormSchemaResult<unknown> => ({ data: draft, success: true }),
      submitLabel: 'Save',
    };
    const control = configured.querySelector<HTMLInputElement>('[name="email"] input')!;
    control.value = 'grace@example.com';
    control.dispatchEvent(new Event('input', { bubbles: true }));
    submit(configured.querySelector('form')!);
    await flush();

    expect(onCommit).toHaveBeenCalledWith({ email: 'grace@example.com' });
  });
});

describe('DeclarativeForm — nested control renders per keystroke', () => {
  it("one keystroke in field k renders only field k's nested Input", () => {
    const fields = Array.from({ length: 10 }, (_unused, i) => ({
      kind: 'input' as const,
      label: `F${i}`,
      name: `f${i}`,
    }));
    const initialValues = Object.fromEntries(fields.map((f) => [f.name, '']));
    const el = mountForm({ fields, initialValues } as never);
    const proto = InputElement.prototype as unknown as { template(): unknown };
    const spy = vi.spyOn(proto, 'template');
    const input = el.querySelector<HTMLInputElement>('[name="f0"] input')!;
    input.value = 'x';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    // Field 0's own draft render + the composer's re-push of its changed value; never the other nine.
    expect(spy.mock.calls.length).toBeLessThanOrEqual(3);
    spy.mockRestore();
  });
});

// One mounted form reused for another record (lit keeps the element across a selection change):
// the pushed `initialValues` must become the baseline `resetDraft()` restores and `isDirty` measures
// against, while a re-push of structurally equal `initialValues` (a catalog tick) keeps the user's
// in-progress edits.
describe('DeclarativeFormElement — re-baselines on changed initialValues', () => {
  interface TaskDraft {
    notes: string;
    title: string;
  }
  function mountTaskForm(onCommit = vi.fn()): {
    config: DeclarativeFormConfiguration<TaskDraft>;
    element: DeclarativeFormElement;
  } {
    const config: DeclarativeFormConfiguration<TaskDraft> = {
      cancelLabel: 'Cancel',
      fields: [
        { kind: 'input', label: 'Title', name: 'title' },
        { kind: 'textarea', label: 'Notes', name: 'notes' },
      ],
      initialValues: { notes: 'A notes', title: 'Task A title' },
      onCancel: vi.fn(),
      onCommit,
      parse: (draft): FormSchemaResult<TaskDraft> => ({
        data: { notes: String(draft.notes), title: String(draft.title) },
        success: true,
      }),
      submitLabel: 'Save',
    };
    const element = mountForm(config as never);
    return { config, element };
  }
  const titleInput = (element: HTMLElement): HTMLInputElement =>
    element.querySelector<HTMLInputElement>('[name="title"] input')!;
  const notesInput = (element: HTMLElement): HTMLTextAreaElement =>
    element.querySelector<HTMLTextAreaElement>('[name="notes"] textarea')!;
  function type(control: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const recordB = { notes: 'B notes', title: 'Task B title' };

  it('new initialValues + resetDraft() show and commit the new record', async () => {
    const onCommit = vi.fn();
    const { config, element } = mountTaskForm(onCommit);
    type(titleInput(element), 'A title, edited');

    element.configuration = { ...config, initialValues: recordB } as DeclarativeFormConfiguration;
    element.resetDraft();

    expect(titleInput(element).value).toBe('Task B title');
    expect(notesInput(element).value).toBe('B notes');
    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).toHaveBeenCalledWith(recordB);
  });

  it('fields the user did not edit follow the new record without a reset', () => {
    const { config, element } = mountTaskForm();
    element.configuration = { ...config, initialValues: recordB } as DeclarativeFormConfiguration;

    expect(titleInput(element).value).toBe('Task B title');
    expect(notesInput(element).value).toBe('B notes');
  });

  it('a re-push with structurally equal initialValues keeps in-progress edits', () => {
    const { config, element } = mountTaskForm();
    type(titleInput(element), 'typed title');

    element.configuration = {
      ...config,
      initialValues: { ...config.initialValues },
    } as DeclarativeFormConfiguration;

    expect(titleInput(element).value).toBe('typed title');
    expect(element.isDirty).toBe(true);
  });

  it('isDirty is measured against the current record', () => {
    const { config, element } = mountTaskForm();
    element.configuration = { ...config, initialValues: recordB } as DeclarativeFormConfiguration;
    expect(element.isDirty).toBe(false);
    expect(element.matches(':state(dirty)')).toBe(false);

    type(titleInput(element), 'Task A title');
    expect(element.isDirty).toBe(true);
    type(titleInput(element), 'Task B title');
    expect(element.isDirty).toBe(false);
  });

  it('an edit kept across a record change stays dirty, and reset discards it', () => {
    const { config, element } = mountTaskForm();
    type(titleInput(element), 'unsaved title');
    element.configuration = { ...config, initialValues: recordB } as DeclarativeFormConfiguration;

    expect(titleInput(element).value).toBe('unsaved title');
    expect(notesInput(element).value).toBe('B notes');
    expect(element.isDirty).toBe(true);
    element.resetDraft();
    expect(titleInput(element).value).toBe('Task B title');
    expect(element.isDirty).toBe(false);
  });
});

// A rejected `onCommit` otherwise surfaces only the generic "Changes were not saved". `onCommitError`
// receives the error and may return field/form issues to show instead.
describe('DeclarativeFormElement — onCommitError', () => {
  const saveFailed = 'Changes were not saved. Review the form and try again.';
  const conflict = new Error('409 Conflict');
  const rejectWithConflict = (): Promise<void> => Promise.reject(conflict);
  const alertText = (element: HTMLElement): string =>
    element.querySelector('[role="alert"]')?.textContent?.trim() ?? '';

  it('a server field error marks the field, shows its message, and keeps the draft', async () => {
    const onCommit = vi.fn(rejectWithConflict);
    const element = mountForm({
      onCommit,
      onCommitError: () => [{ message: 'Another task already uses this name.', path: ['name'] }],
    });
    const input = element.querySelector<HTMLInputElement>('[name="name"] input')!;
    input.value = 'Grace';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    submit(element.querySelector('form')!);
    await flush();

    expect(alertText(element)).toBe('Another task already uses this name.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.value).toBe('Grace');
    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).toHaveBeenLastCalledWith({ name: 'Grace' });
  });

  it('a form-level message from onCommitError is shown above the fields', async () => {
    const element = mountForm({
      onCommit: rejectWithConflict,
      onCommitError: (error) => [{ message: `Not saved: ${(error as Error).message}.`, path: [] }],
    });

    submit(element.querySelector('form')!);
    await flush();

    expect(element.textContent).toContain('Not saved: 409 Conflict.');
  });

  it('onCommitError receives the original error object', async () => {
    const onCommitError = vi.fn();
    const element = mountForm({ onCommit: rejectWithConflict, onCommitError });

    submit(element.querySelector('form')!);
    await flush();

    expect(onCommitError).toHaveBeenCalledTimes(1);
    expect(onCommitError.mock.calls[0]![0]).toBe(conflict);
  });

  it('without onCommitError, or when it returns nothing, the generic message stays', async () => {
    const unmapped = mountForm({ onCommit: rejectWithConflict });
    const observedOnly = mountForm({ onCommit: rejectWithConflict, onCommitError: () => {} });

    submit(unmapped.querySelector('form')!);
    submit(observedOnly.querySelector('form')!);
    await flush();

    expect(alertText(unmapped)).toBe(saveFailed);
    expect(alertText(observedOnly)).toBe(saveFailed);
    expect(unmapped.querySelector('[name="name"] input')!.getAttribute('aria-invalid')).not.toBe(
      'true'
    );
  });
});

// While a commit is in flight the controls take no input but stay enabled, so the focused one keeps
// focus (the real-browser half is `declarative-form-element.browser.test.ts`); a failed commit then
// moves focus to what needs fixing.
describe('DeclarativeFormElement — controls while submitting and focus after a failure', () => {
  const fields: DeclarativeFormConfiguration['fields'] = [
    { kind: 'input', label: 'Name', name: 'name' },
    { kind: 'textarea', label: 'Notes', name: 'notes' },
    { kind: 'number', label: 'Count', name: 'count' },
    { kind: 'checkbox', label: 'Urgent', name: 'urgent' },
    {
      kind: 'select',
      label: 'Size',
      name: 'size',
      options: [
        { label: 'S', value: 's' },
        { label: 'L', value: 'l' },
      ],
    },
  ];
  const initialValues = { count: '1', name: 'Ada', notes: '', size: 's', urgent: false };

  /** A form whose commit stays in flight until the test settles it. */
  function mountPending(overrides: Partial<DeclarativeFormConfiguration<NameDraft>> = {}): {
    element: DeclarativeFormElement;
    reject: () => void;
    resolve: () => void;
  } {
    let commit = Promise.withResolvers<void>();
    const element = mountForm({
      fields,
      initialValues,
      onCommit: () => {
        commit = Promise.withResolvers<void>();
        return commit.promise;
      },
      ...overrides,
    });
    return {
      element,
      reject: () => commit.reject(new Error('offline')),
      resolve: () => commit.resolve(),
    };
  }

  const controls = (element: HTMLElement): HTMLElement[] => [
    ...element.querySelectorAll<HTMLElement>('input, select, textarea, button'),
  ];

  it('marks every control aria-disabled instead of disabling it, and unmarks it afterwards', async () => {
    const { element, resolve } = mountPending();

    submit(element.querySelector('form')!);
    await flush();

    for (const control of controls(element)) {
      expect(control.matches(':disabled'), control.outerHTML).toBe(false);
      expect(control.getAttribute('aria-disabled'), control.outerHTML).toBe('true');
    }
    expect(element.querySelector('[name="name"] input')!.hasAttribute('readonly')).toBe(true);
    expect(element.querySelector('[name="notes"] textarea')!.hasAttribute('readonly')).toBe(true);
    expect(element.querySelector('input[name="count"]')!.hasAttribute('readonly')).toBe(true);

    resolve();
    await flush();

    for (const control of controls(element)) {
      expect(control.hasAttribute('aria-disabled'), control.outerHTML).toBe(false);
      expect(control.hasAttribute('readonly'), control.outerHTML).toBe(false);
    }
  });

  it('refuses a checkbox toggle, a select change and Cancel while submitting', async () => {
    const onCancel = vi.fn();
    const onDraftChange = vi.fn();
    const { element } = mountPending({ onCancel, onDraftChange });
    onDraftChange.mockClear(); // the first configuration reports its draft

    submit(element.querySelector('form')!);
    await flush();
    const checkbox = element.querySelector<HTMLInputElement>('input[name="urgent"]')!;
    checkbox.click();
    const select = element.querySelector<HTMLSelectElement>('select[name="size"]')!;
    select.value = 'l';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    [...element.querySelectorAll('button')]
      .find((b) => b.textContent!.trim() === 'Cancel')!
      .click();

    expect(checkbox.checked).toBe(false);
    expect(select.value).toBe('s');
    expect(onDraftChange).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('a failed commit focuses the first control it marks invalid', async () => {
    const { element, reject } = mountPending({
      onCommitError: () => [
        { message: 'Too many.', path: ['count'] },
        { message: 'Taken.', path: ['name'] },
      ],
    });
    element.querySelector<HTMLButtonElement>('button[type="submit"]')!.focus();

    submit(element.querySelector('form')!);
    await flush();
    reject();
    await flush();

    expect(document.activeElement).toBe(element.querySelector('[name="name"] input'));
  });

  it('a failed commit with no field to fix focuses the summary', async () => {
    const { element, reject } = mountPending();
    element.querySelector<HTMLButtonElement>('button[type="submit"]')!.focus();

    submit(element.querySelector('form')!);
    await flush();
    reject();
    await flush();

    const summary = element.querySelector('[role="alert"]');
    expect(summary).not.toBeNull();
    expect(document.activeElement).toBe(summary);
  });
});

// An edit clears the error of the field it changes, not every field's.
describe('DeclarativeFormElement — an edit clears only its own field’s error', () => {
  function mountRequired(): DeclarativeFormElement {
    return mountForm({
      fields: [
        { kind: 'input', label: 'First', name: 'first' },
        { kind: 'input', label: 'Second', name: 'second' },
        { kind: 'input', label: 'Third', name: 'third' },
      ],
      initialValues: { first: '', second: '', third: '' },
      parse: (draft) => {
        const issues = ['first', 'second', 'third']
          .filter((name) => draft[name] === '')
          .map((name) => ({ message: '', path: [name] }));
        return issues.length > 0
          ? { error: { issues }, success: false }
          : { data: { name: '' }, success: true };
      },
    });
  }
  const input = (element: HTMLElement, name: string): HTMLInputElement =>
    element.querySelector<HTMLInputElement>(`[name="${name}"] input`)!;
  const type = (element: HTMLElement, name: string, value: string): void => {
    input(element, name).value = value;
    input(element, name).dispatchEvent(new Event('input', { bubbles: true }));
  };
  const summaryText = (element: HTMLElement): string =>
    element.querySelector('[role="alert"]')?.textContent?.trim() ?? '';

  it('typing in one invalid field leaves the others invalid and the summary in place', async () => {
    const element = mountRequired();
    submit(element.querySelector('form')!);
    await flush();
    expect(summaryText(element)).toBe('Review the highlighted fields.');

    type(element, 'first', 'a');
    await flush();

    expect(input(element, 'first').getAttribute('aria-invalid')).not.toBe('true');
    expect(input(element, 'second').getAttribute('aria-invalid')).toBe('true');
    expect(input(element, 'third').getAttribute('aria-invalid')).toBe('true');
    expect(summaryText(element)).toBe('Review the highlighted fields.');
  });

  it('once one invalid field remains, the summary names it', async () => {
    const element = mountRequired();
    submit(element.querySelector('form')!);
    await flush();

    type(element, 'first', 'a');
    type(element, 'second', 'b');
    await flush();

    expect(summaryText(element)).toBe('Third is not valid.');
    expect(input(element, 'third').getAttribute('aria-invalid')).toBe('true');

    type(element, 'third', 'c');
    await flush();
    expect(element.querySelector('[role="alert"]')).toBeNull();
  });
});

// The browser persists what `ElementInternals.setFormValue` stores as `state` with the session-history
// entry and hands it back through `formStateRestoreCallback`. A password or one-time code must not be
// part of it. jsdom's `attachInternals()` has no `setFormValue`, so the internals are recorded.
describe('DeclarativeFormElement — secret fields stay out of the restorable state', () => {
  type FormValue = File | FormData | string | null;
  const recorded = new WeakMap<HTMLElement, (readonly [FormValue, FormValue | undefined])[]>();

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'attachInternals').mockImplementation(function (
      this: HTMLElement
    ) {
      const calls: (readonly [FormValue, FormValue | undefined])[] = [];
      recorded.set(this, calls);
      return {
        ariaInvalid: null,
        form: this.closest('form'),
        reportValidity: (): boolean => true,
        setFormValue: (value: FormValue, state?: FormValue): void => {
          calls.push([value, ownState(state)]);
        },
        setValidity: (): void => {},
      } as unknown as ElementInternals;
    });
  });

  afterEach(() => vi.restoreAllMocks());

  function mountLoginForm(
    onCommit: (value: unknown) => void = vi.fn(),
    onDraftChange: (draft: DeclarativeDraftLike) => void = vi.fn()
  ): DeclarativeFormElement {
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    document.body.append(element);
    element.configuration = {
      cancelLabel: 'Cancel',
      fields: [
        { autocomplete: 'username', kind: 'input', label: 'User', name: 'user' },
        { autocomplete: 'current-password', kind: 'input', label: 'Password', name: 'password' },
        { autocomplete: 'new-password', kind: 'input', label: 'New password', name: 'next' },
        { autocomplete: 'one-time-code', kind: 'input', label: 'Code', name: 'code' },
        { kind: 'textarea', label: 'Note', name: 'note' },
      ],
      initialValues: { code: '', next: '', note: '', password: '', user: '' },
      onCancel: vi.fn(),
      onCommit,
      onDraftChange,
      parse: (draft): FormSchemaResult<unknown> => ({ data: draft, success: true }),
      submitLabel: 'Save',
    };
    return element;
  }

  function typeInto(element: HTMLElement, name: string, value: string): void {
    const control = element.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `[name="${name}"]`
    )!;
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
  }

  it('fields with a password or one-time-code autocomplete token are excluded from the restorable state', async () => {
    const onCommit = vi.fn();
    const element = mountLoginForm(onCommit);
    typeInto(element, 'user', 'ada');
    typeInto(element, 'password', 'hunter2');
    typeInto(element, 'next', 'correct-horse');
    typeInto(element, 'code', '123456');
    typeInto(element, 'note', 'hello');

    const calls = recorded.get(element)!;
    const [value, state] = calls.at(-1)!;
    expect(JSON.parse(ownState(state) as string)).toEqual({ note: 'hello', user: 'ada' });
    // The submission value keeps every field.
    expect(JSON.parse(value as string)).toEqual({
      code: '123456',
      next: 'correct-horse',
      note: 'hello',
      password: 'hunter2',
      user: 'ada',
    });
    for (const [, each] of calls) {
      expect(String(each)).not.toMatch(/hunter2|correct-horse|123456/u);
    }
    // The nested `<sb-input>` for a secret field offers no restorable state of its own either.
    const nestedPassword = element.querySelector('[name="password"]')!.closest('sb-input')!;
    expect(recorded.get(nestedPassword as HTMLElement)!.every(([, each]) => each === null)).toBe(
      true
    );

    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).toHaveBeenCalledWith({
      code: '123456',
      next: 'correct-horse',
      note: 'hello',
      password: 'hunter2',
      user: 'ada',
    });
    const [submitted, submittedState] = calls.at(-1)!;
    expect(String(submitted)).toContain('hunter2');
    expect(JSON.parse(submittedState as string)).toEqual({ note: 'hello', user: 'ada' });
  });

  it('a restored state repopulates non-secret fields and ignores secret ones', () => {
    const onDraftChange = vi.fn();
    const element = mountLoginForm(vi.fn(), onDraftChange);
    element.formStateRestoreCallback(
      JSON.stringify({
        code: '123456',
        next: 'correct-horse',
        note: 'hello',
        password: 'hunter2',
        user: 'ada',
      }),
      'restore'
    );
    expect(onDraftChange).toHaveBeenLastCalledWith({
      code: '',
      next: '',
      note: 'hello',
      password: '',
      user: 'ada',
    });
  });

  it('a state restored before the first configuration ignores secret fields', () => {
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    element.formStateRestoreCallback(
      JSON.stringify({ password: 'hunter2', user: 'ada' }),
      'restore'
    );
    const onDraftChange = vi.fn();
    document.body.append(element);
    element.configuration = {
      cancelLabel: 'Cancel',
      fields: [
        { autocomplete: 'username', kind: 'input', label: 'User', name: 'user' },
        { autocomplete: 'current-password', kind: 'input', label: 'Password', name: 'password' },
      ],
      initialValues: { password: '', user: '' },
      onCancel: vi.fn(),
      onCommit: vi.fn(),
      onDraftChange,
      parse: (draft): FormSchemaResult<unknown> => ({ data: draft, success: true }),
      submitLabel: 'Save',
    };
    expect(onDraftChange).toHaveBeenLastCalledWith({ password: '', user: 'ada' });
  });
});

describe('DeclarativeFormElement — a restored state reaches the nested controls (§5k Rule 2)', () => {
  let restorableConfiguration: DeclarativeFormConfiguration;
  function mountRestorable(
    onCommit: (value: unknown) => void = vi.fn(),
    restoreFirst: string | null = null
  ): DeclarativeFormElement {
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    if (restoreFirst !== null) {
      element.formStateRestoreCallback(restoreFirst, 'restore');
    }
    document.body.append(element);
    restorableConfiguration = {
      cancelLabel: 'Cancel',
      fields: [
        { kind: 'input', label: 'Name', name: 'name' },
        { kind: 'textarea', label: 'Notes', name: 'notes' },
        {
          kind: 'select',
          label: 'P',
          name: 'p',
          options: [
            { label: 'a', value: 'a' },
            { label: 'b', value: 'b' },
          ],
        },
        { autocomplete: 'current-password', kind: 'input', label: 'Password', name: 'password' },
      ],
      initialValues: { name: 'Ada', notes: '', p: 'a', password: '' },
      onCancel: vi.fn(),
      onCommit,
      parse: (draft): FormSchemaResult<unknown> => ({ data: { ...draft }, success: true }),
      submitLabel: 'Save',
    };
    element.configuration = restorableConfiguration;
    return element;
  }

  const nameInput = (element: HTMLElement): HTMLInputElement =>
    element.querySelector<HTMLInputElement>('[name="name"] input')!;
  const notesArea = (element: HTMLElement): HTMLTextAreaElement =>
    element.querySelector<HTMLTextAreaElement>('[name="notes"] textarea')!;

  it('restored state is shown in nested input and textarea', async () => {
    const element = mountRestorable();
    element.formStateRestoreCallback(
      JSON.stringify({ name: 'Restored', notes: 'N', p: 'b' }),
      'restore'
    );
    await flush();
    expect(nameInput(element).value).toBe('Restored');
    expect(notesArea(element).value).toBe('N');
    expect(element.querySelector<HTMLSelectElement>('select[name="p"]')!.value).toBe('b');
  });

  it('restore then submit commits what the inputs display', async () => {
    const onCommit = vi.fn();
    const element = mountRestorable(onCommit);
    element.formStateRestoreCallback(
      JSON.stringify({ name: 'Restored', notes: 'N', p: 'b' }),
      'restore'
    );
    await flush();
    const shown = { name: nameInput(element).value, notes: notesArea(element).value };
    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).toHaveBeenCalledWith({ ...shown, p: 'b', password: '' });
    expect(shown).toEqual({ name: 'Restored', notes: 'N' });
  });

  it('a state restored before the first configuration lands in the nested controls', async () => {
    const element = mountRestorable(vi.fn(), JSON.stringify({ name: 'Early', notes: 'E' }));
    await flush();
    expect(nameInput(element).value).toBe('Early');
    expect(notesArea(element).value).toBe('E');
  });

  it('an ignored restore neither rebuilds nor clears the nested controls', async () => {
    const element = mountRestorable();
    nameInput(element).value = 'typed';
    nameInput(element).dispatchEvent(new Event('input', { bubbles: true }));
    const before = nameInput(element);
    const nested = element.querySelector('sb-input') as InputElement;
    const written = vi.spyOn(nested, 'value', 'set');
    element.formStateRestoreCallback('not json', 'restore');
    element.formStateRestoreCallback(null, 'restore');
    await flush();
    expect(written).not.toHaveBeenCalled();
    expect(nameInput(element)).toBe(before);
    expect(nameInput(element).value).toBe('typed');
    // A later re-render (an edit elsewhere) must not consume a stale mark either.
    notesArea(element).value = 'more';
    notesArea(element).dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
    expect(nameInput(element).value).toBe('typed');
  });

  it('isDirty after a restore is measured against the baseline', () => {
    const element = mountRestorable();
    element.formStateRestoreCallback(JSON.stringify({ name: 'Other' }), 'restore');
    expect(element.isDirty).toBe(true);
    element.formStateRestoreCallback(JSON.stringify({ name: 'Ada' }), 'restore');
    expect(element.isDirty).toBe(false);
    expect(nameInput(element).value).toBe('Ada');
  });

  it('focus and caret in a field the restore does not change survive', async () => {
    const element = mountRestorable();
    const input = nameInput(element);
    input.value = 'Ada Lovelace';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    input.setSelectionRange(2, 5);
    element.formStateRestoreCallback(JSON.stringify({ notes: 'N' }), 'restore');
    await flush();
    expect(notesArea(element).value).toBe('N');
    expect(nameInput(element)).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Ada Lovelace');
    expect([input.selectionStart, input.selectionEnd]).toEqual([2, 5]);
  });

  it('a secret field is neither restored nor cleared by the resync', async () => {
    const element = mountRestorable();
    const password = element.querySelector<HTMLInputElement>('[name="password"] input')!;
    password.value = 'hunter2';
    password.dispatchEvent(new Event('input', { bubbles: true }));
    element.formStateRestoreCallback(
      JSON.stringify({ name: 'Restored', password: 'leaked' }),
      'restore'
    );
    await flush();
    expect(nameInput(element).value).toBe('Restored');
    expect(password.value).toBe('hunter2');
  });

  it('a marked control that is not rendered in this pass keeps its mark', async () => {
    const element = mountRestorable();
    const config = restorableConfiguration;
    element.configuration = { ...config, fields: config.fields.filter((f) => f.name !== 'notes') };
    await flush();
    element.formStateRestoreCallback(JSON.stringify({ notes: 'Later' }), 'restore');
    await flush();
    element.configuration = config;
    await flush();
    expect(notesArea(element).value).toBe('Later');
  });
});

describe('DeclarativeFormElement — which members of a restored state are used', () => {
  const FIELDS: DeclarativeFormConfiguration['fields'] = [
    { kind: 'input', label: 'Name', name: 'name' },
    { kind: 'number', label: 'Count', name: 'count' },
    { kind: 'checkbox', label: 'Done', name: 'done' },
    {
      kind: 'checkboxes',
      label: 'Tags',
      name: 'tags',
      options: [
        { label: 'a', value: 'a' },
        { label: 'b', value: 'b' },
      ],
    },
    { autocomplete: 'current-password', kind: 'input', label: 'Password', name: 'password' },
  ];

  function restoreOver(
    initialValues: DeclarativeFormConfiguration['initialValues'],
    state: string
  ): DeclarativeDraftLike {
    const element = document.createElement(
      'sb-declarative-form-label-test'
    ) as DeclarativeFormElement;
    document.body.append(element);
    const onDraftChange = vi.fn<(draft: DeclarativeDraftLike) => void>();
    element.configuration = {
      cancelLabel: 'Cancel',
      fields: FIELDS,
      initialValues,
      onCancel: vi.fn(),
      onCommit: vi.fn(),
      onDraftChange,
      parse: (draft): FormSchemaResult<unknown> => ({ data: draft, success: true }),
      submitLabel: 'Save',
    };
    element.formStateRestoreCallback(state, 'restore');
    return onDraftChange.mock.lastCall![0];
  }

  it('restores a field that initialValues leaves out, except a secret one', () => {
    const state = { count: '3', done: true, name: 'Ada', password: 'hunter2', tags: ['b'] };
    expect(restoreOver({}, JSON.stringify(state))).toEqual({
      count: '3',
      done: true,
      name: 'Ada',
      tags: ['b'],
    });
  });

  it('ignores a value its field cannot hold and a member that is neither a field nor in the draft', () => {
    const state = '{"name":5,"count":3,"done":"yes","tags":[1],"gone":"x","__proto__":{"p":1}}';
    expect(restoreOver({}, state)).toEqual({});
    const initialValues = { count: '1', done: false, hidden: 'h', name: 'Ada', tags: ['a'] };
    expect(restoreOver(initialValues, state)).toEqual(initialValues);
    expect(restoreOver(initialValues, '{"hidden":"kept"}')).toEqual({
      ...initialValues,
      hidden: 'kept',
    });
  });
});

describe('DeclarativeFormElement — field names', () => {
  const field = (name: string): DeclarativeFormConfiguration['fields'][number] => ({
    kind: 'number',
    label: 'Field',
    name,
  });
  const push = (...names: string[]): DeclarativeFormElement =>
    mountForm({
      fields: names.map(field),
      initialValues: Object.fromEntries(names.map((name) => [name, ''])),
    } as Partial<DeclarativeFormConfiguration<NameDraft>>);

  it('rejects a name with a lone surrogate at configuration time, naming the field', () => {
    expect(() => push('a\uD800')).toThrowError(/DeclarativeFormElement.*"a\\ud800".*surrogate/);
    expect(() => push('\uDFFFb')).toThrowError(/surrogate/);
  });

  it('rejects an empty name', () => {
    expect(() => push('')).toThrowError(/DeclarativeFormElement.*empty/);
  });

  it('rejects a duplicate name, naming it', () => {
    expect(() => push('city', 'zip', 'city')).toThrowError(
      /DeclarativeFormElement.*"city".*more than one field/
    );
  });

  it('keeps the previous configuration when a later one is rejected', async () => {
    const element = mountForm();
    const previous = element.querySelector('[name="name"] input');
    expect(previous).not.toBeNull();
    expect(() => {
      element.configuration = {
        cancelLabel: 'Cancel',
        fields: [field('x\uD800')],
        initialValues: {},
        onCancel: vi.fn(),
        onCommit: vi.fn(),
        parse: () => ({ data: {}, success: true }),
        submitLabel: 'Save',
      };
    }).toThrowError(/surrogate/);
    await flush();
    expect(element.querySelector('[name="name"] input')).toBe(previous);
  });

  it('renders names with spaces, percent signs and astral characters with distinct control ids', () => {
    const element = push('first name', '100%', '100%25', '\u{1F600}');
    const ids = [...element.querySelectorAll('input[type="number"]')].map((input) => input.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).not.toMatch(/\s/);
  });
});

// Option nodes are reused by position when the list changes, and an option the user has picked no
// longer follows its `selected` attribute, so these go through real selections before each push.
describe('DeclarativeFormElement — a select follows the draft when its options change', () => {
  interface Option {
    label: string;
    value: string;
  }
  const a: Option = { label: 'Alpha', value: 'a' };
  const b: Option = { label: 'Bravo', value: 'b' };
  const c: Option = { label: 'Charlie', value: 'c' };

  const selectOf = (element: HTMLElement): HTMLSelectElement => element.querySelector('select')!;

  /** A form with one select, and `push`, which configures it again as a catalog refresh does. */
  function mountSelect(
    options: readonly Option[],
    onCommit = vi.fn<() => Promise<void> | void>(),
    initial: Partial<DeclarativeFormConfiguration> = {}
  ) {
    const onCancel = vi.fn();
    const configure = (
      next: readonly Option[],
      overrides: Partial<DeclarativeFormConfiguration> = {}
    ): DeclarativeFormConfiguration => ({
      cancelLabel: 'Cancel',
      fields: [{ kind: 'select', label: 'Size', name: 'size', options: next }],
      initialValues: { size: 'a' },
      onCancel,
      onCommit,
      parse: (draft): FormSchemaResult<unknown> => ({ data: { ...draft }, success: true }),
      submitLabel: 'Save',
      ...overrides,
    });
    const element = mountForm(
      configure(options, initial) as DeclarativeFormConfiguration<NameDraft>
    );
    const push = (...args: Parameters<typeof configure>): void => {
      element.configuration = configure(...args);
    };
    return { element, onCommit, push };
  }

  /** What the user sees, and what a native submission of the inner form would carry. */
  const shown = (element: HTMLElement) => ({
    entry: new FormData(element.querySelector('form')!).get('size'),
    text: selectOf(element).selectedOptions[0]?.textContent!.trim(),
    value: selectOf(element).value,
  });

  const choose = async (element: HTMLElement, ...values: string[]): Promise<void> => {
    for (const value of values) {
      await userEvent.selectOptions(selectOf(element), value);
      await flush();
    }
  };

  it.each([
    { after: [b, a], chosen: ['b', 'a'], draft: a, how: 'reordered, back at the baseline' },
    { after: [b, a], chosen: ['b'], draft: b, how: 'reordered, still dirty' },
    { after: [c, a, b], chosen: ['b'], draft: b, how: 'given an option before the choice' },
    { after: [c, a, b], chosen: ['b', 'a'], draft: a, how: 'given an option before the baseline' },
    {
      after: [
        { label: 'Second', value: 'b' },
        { label: 'First', value: 'a' },
      ],
      chosen: ['b', 'a'],
      draft: { label: 'First', value: 'a' },
      how: 'relabelled and reordered',
    },
  ])('shows and commits the draft after the options are $how', async ({ after, chosen, draft }) => {
    const { element, onCommit, push } = mountSelect([a, b]);
    const select = selectOf(element);
    await choose(element, ...chosen);
    select.focus();
    const dirty = element.isDirty;

    push(after);

    expect(selectOf(element)).toBe(select);
    expect(document.activeElement).toBe(select);
    expect(element.isDirty).toBe(dirty);
    expect(shown(element)).toEqual({ entry: draft.value, text: draft.label, value: draft.value });
    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).toHaveBeenCalledWith({ size: draft.value });
  });

  it('follows a reset and a refreshed baseline that arrive with a new order', async () => {
    const { element, push } = mountSelect([a, b]);
    await choose(element, 'b');

    push([b, a]);
    element.resetDraft();
    expect(shown(element)).toEqual({ entry: 'a', text: 'Alpha', value: 'a' });

    push([c, a, b], { initialValues: { size: 'b' } });
    expect(shown(element)).toEqual({ entry: 'b', text: 'Bravo', value: 'b' });
  });

  it('keeps the draft selected in a form disabled by the same push', async () => {
    const { element, push } = mountSelect([a, b]);
    await choose(element, 'b');

    push([b, a], { disabled: true });

    expect(selectOf(element).disabled).toBe(true);
    expect(selectOf(element).value).toBe('b');
  });

  it('shows the value being saved when the options change during a submit', async () => {
    const commit = Promise.withResolvers<void>();
    const { element, onCommit, push } = mountSelect(
      [a, b],
      vi.fn(() => commit.promise)
    );
    await choose(element, 'b');
    submit(element.querySelector('form')!);
    await flush();

    push([b, a]);
    // The control is aria-disabled, so make the change it would report if the browser allowed one.
    selectOf(element).value = 'a';
    selectOf(element).dispatchEvent(new Event('change', { bubbles: true }));

    expect(shown(element)).toEqual({ entry: 'b', text: 'Bravo', value: 'b' });
    expect(onCommit).toHaveBeenCalledWith({ size: 'b' });
    commit.resolve();
    await flush();
  });

  const NOTHING = { entry: null, text: undefined, value: '' };

  it.each(['', 'gone'])(
    'shows and commits nothing for the initial value %j that no option holds',
    async (size) => {
      const { element, onCommit } = mountSelect([a, b], undefined, { initialValues: { size } });

      expect(shown(element)).toEqual(NOTHING);
      expect(element.isDirty).toBe(false);
      submit(element.querySelector('form')!);
      await flush();
      expect(onCommit).toHaveBeenCalledWith({ size: '' });
    }
  );

  it('shows and commits nothing while the chosen option is gone, and the choice when it is back', async () => {
    const { element, onCommit, push } = mountSelect([a, b]);
    const select = selectOf(element);
    await choose(element, 'b');
    select.focus();

    push([a, c]);
    expect(shown(element)).toEqual(NOTHING);
    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).toHaveBeenLastCalledWith({ size: '' });

    push([a, b, c]);
    expect(selectOf(element)).toBe(select);
    expect(document.activeElement).toBe(select);
    expect(element.isDirty).toBe(true);
    expect(shown(element)).toEqual({ entry: 'b', text: 'Bravo', value: 'b' });
    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).toHaveBeenLastCalledWith({ size: 'b' });
  });

  it('keeps the missing choice in the restorable state, not in the value an outer form submits', async () => {
    const setFormValue = vi.spyOn(ElementInternals.prototype, 'setFormValue');
    const { element, push } = mountSelect([a, b]);
    await choose(element, 'b');

    push([a, c]);

    const [value, state] = setFormValue.mock.lastCall!;
    expect(JSON.parse(value as string)).toEqual({ size: '' });
    expect(JSON.parse(ownState(state) as string)).toEqual({ size: 'b' });
    setFormValue.mockRestore();
  });

  it('blocks the commit of a required select while no option holds its value', async () => {
    const { element, onCommit, push } = mountSelect([a, b]);
    const field = (options: readonly Option[]) => ({
      fields: [{ kind: 'select', label: 'Size', name: 'size', options, required: true }] as const,
    });
    push([a, b], field([a, b]));
    await choose(element, 'b');
    push([a, c], field([a, c]));

    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).not.toHaveBeenCalled();
    expect(selectOf(element).getAttribute('aria-invalid')).toBe('true');
    expect(selectOf(element).validity.valid).toBe(false);

    await choose(element, 'c');
    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).toHaveBeenCalledWith({ size: 'c' });
  });

  it('leaves a required select whose empty value is an option to parse', async () => {
    const none = { label: 'None', value: '' };
    const { element, onCommit, push } = mountSelect([a, b]);
    push([none, a], {
      fields: [{ kind: 'select', label: 'Size', name: 'size', options: [none, a], required: true }],
      initialValues: { size: '' },
    });

    expect(shown(element)).toEqual({ entry: '', text: 'None', value: '' });
    submit(element.querySelector('form')!);
    await flush();
    expect(onCommit).toHaveBeenCalledWith({ size: '' });
  });

  it('shows an empty option that arrives after nothing was selected', () => {
    const { element, push } = mountSelect([a, b], undefined, { initialValues: { size: '' } });
    expect(selectOf(element).selectedIndex).toBe(-1);

    push([a, { label: 'None', value: '' }], { initialValues: { size: '' } });
    expect(shown(element)).toEqual({ entry: '', text: 'None', value: '' });
  });
});
