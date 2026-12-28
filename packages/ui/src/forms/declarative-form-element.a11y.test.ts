// Per-field validation messages on multi-field declarative forms (WCAG 2.2 SC 3.3.1 Error
// Identification / SC 3.3.3 Error Suggestion).
//
// `FormAssociatedElement` puts a message for every invalid field (the issue's own, or "<Label> is
// not valid." for one without text) into `validationIssuesByField`, and `DeclarativeFormElement.fieldTemplate()` renders it in a
// per-field slot. With 2+ invalid fields the form-level summary is the generic "Review the
// highlighted fields.", so without per-field slots every invalid control's `aria-describedby` would
// point at that one generic string, and a screen-reader user landing on a highlighted control would
// learn only that something, somewhere, is wrong.
//
// With a single invalid field the summary carries that field's text, and the slot under the field
// still shows it: every error sits next to its field. These tests pin both.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  defineDeclarativeForm,
  DeclarativeFormElement,
  type DeclarativeField,
} from './declarative-form-element.js';
import { configure, type FormTestOptions } from './declarative-form.test.support.js';
import { type FormSchemaResult } from '@statebloom/view/forms';
import { defineElement } from '@statebloom/view';
import { taskEnd } from '../declared.test.support.js';
import type { InputElement } from '../input.js';

defineDeclarativeForm('sb-declarative-form-a11y-test');

// Exposes the otherwise-`protected` `fieldErrorId` so its validity independence (the invariant
// `fieldErrorId`'s own doc comment names) is directly assertable rather than only inferable from the
// describedby behavior the rest of this file covers.
class ExposedFieldErrorIdForm extends DeclarativeFormElement {
  public exposeFieldErrorId(field: string): string {
    return this.fieldErrorId(field);
  }

  public exposeSummaryId(): string {
    return this.validationSummaryId;
  }
}
defineElement('sb-declarative-form-field-error-id-test', ExposedFieldErrorIdForm);

/** A form whose `parse` fails for every field left blank, so a test picks how many are invalid. */
/** The per-field error id and the summary id this exact instance generates. */
function errorId(element: DeclarativeFormElement, field: string): string {
  return (element as ExposedFieldErrorIdForm).exposeFieldErrorId(field);
}
function summaryId(element: DeclarativeFormElement): string {
  return (element as ExposedFieldErrorIdForm).exposeSummaryId();
}
function idSelector(id: string): string {
  return `[id="${id}"]`;
}

function mountForm(initialValues: Record<string, string>): DeclarativeFormElement {
  const configuration: FormTestOptions = {
    cancelLabel: 'Cancel',
    fields: [
      { kind: 'input', label: 'Email', name: 'email' },
      { kind: 'input', label: 'Full name', name: 'fullName' },
      { kind: 'textarea', label: 'Reason', name: 'reason' },
    ],
    initialValues,
    onFormCancel: vi.fn(),
    commit: vi.fn(),
    parse: (draft): FormSchemaResult<unknown> => {
      const issues = Object.entries(draft)
        .filter(([, value]) => value === '')
        .map(([name]) => ({ message: '', path: [name] }));
      return issues.length > 0
        ? { error: { issues }, success: false }
        : { data: draft, success: true };
    },
    submitLabel: 'Save',
  };
  const element = document.createElement(
    'sb-declarative-form-field-error-id-test'
  ) as ExposedFieldErrorIdForm;
  configure(element, configuration);
  document.body.append(element);
  return element;
}

/** Submit, and wait for the render of the nested `<sb-input>` and `<sb-textarea>`. */
async function submit(element: DeclarativeFormElement): Promise<void> {
  element
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await taskEnd();
}

/** The native control of a field: the element with the name, or the one inside it. */
function control(element: DeclarativeFormElement, name: string): HTMLElement {
  const named = [...element.querySelectorAll<HTMLElement>('[name]')].find(
    (node) => node.getAttribute('name') === name
  )!;
  return named.querySelector<HTMLElement>('input, textarea') ?? named;
}

/** The text of whatever element(s) `control`'s `aria-describedby` actually resolves to. */
function describedByText(element: DeclarativeFormElement, name: string): string {
  const ids = (control(element, name).getAttribute('aria-describedby') ?? '')
    .split(/\s+/u)
    .filter(Boolean);
  return ids
    .map((id) => element.querySelector(`#${id}`)?.textContent?.trim() ?? `<dangling:${id}>`)
    .join(' | ');
}

/** The `<sb-input>` of a field. */
const nested = (element: DeclarativeFormElement, name: string): InputElement =>
  element.querySelector<InputElement>(`sb-input[name="${name}"]`)!;

afterEach(() => {
  document.body.replaceChildren();
});

describe('DeclarativeFormElement — per-field validation messages', () => {
  it('surfaces each invalid field its own message when 2+ fields are invalid', async () => {
    const element = mountForm({ email: '', fullName: '', reason: 'ok' });

    await submit(element);

    expect(describedByText(element, 'email')).toBe('Email is not valid.');
    expect(describedByText(element, 'fullName')).toBe('Full name is not valid.');
  });

  it('associates the per-field message with its own control, not the shared summary', async () => {
    const element = mountForm({ email: '', fullName: '', reason: 'ok' });

    await submit(element);

    expect(control(element, 'email').getAttribute('aria-describedby')).toBe(
      errorId(element, 'email')
    );
    expect(control(element, 'fullName').getAttribute('aria-describedby')).toBe(
      errorId(element, 'fullName')
    );
    // The generic summary is still rendered for the form as a whole.
    expect(element.querySelector(idSelector(summaryId(element)))?.textContent?.trim()).toBe(
      'Review the highlighted fields.'
    );
  });

  it('renders the per-field slot for a non-input kind too (textarea)', async () => {
    const element = mountForm({ email: '', fullName: 'Ada', reason: '' });

    await submit(element);

    expect(describedByText(element, 'reason')).toBe('Reason is not valid.');
  });

  it('keeps exactly one live region so a failure is announced once', async () => {
    const element = mountForm({ email: '', fullName: '', reason: '' });

    await submit(element);

    expect(element.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(element.querySelectorAll('[aria-live]')).toHaveLength(0);
  });

  it('shows the message under a single invalid field too, described by that slot only', async () => {
    const element = mountForm({ email: '', fullName: 'Ada', reason: 'ok' });

    await submit(element);

    expect(element.querySelector(idSelector(summaryId(element)))?.textContent?.trim()).toBe(
      'Email is not valid.'
    );
    expect(control(element, 'email').getAttribute('aria-describedby')).toBe(
      errorId(element, 'email')
    );
    expect(describedByText(element, 'email')).toBe('Email is not valid.');
    expect(element.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  it('drops the per-field slot and its describedby token once the field becomes valid', async () => {
    const element = mountForm({ email: '', fullName: '', reason: 'ok' });
    await submit(element);
    expect(element.querySelector(idSelector(errorId(element, 'email')))).not.toBeNull();

    const email = control(element, 'email') as HTMLInputElement;
    email.value = 'ada@example.com';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    await submit(element);

    expect(element.querySelector(idSelector(errorId(element, 'email')))).toBeNull();
    expect(email.getAttribute('aria-describedby')).toBeNull();
    expect(email.getAttribute('aria-invalid')).toBe('false');
  });
});

describe('DeclarativeFormElement — aria-describedby merge policy', () => {
  it('preserves a foreign describedby token and puts the error id first', async () => {
    const element = mountForm({ email: '', fullName: '', reason: 'ok' });
    nested(element, 'email').describedby = 'consumer-help';

    await submit(element);

    expect(control(element, 'email').getAttribute('aria-describedby')).toBe(
      `${errorId(element, 'email')} consumer-help`
    );
  });

  it('removes only its own token when the field recovers, leaving the foreign one', async () => {
    const element = mountForm({ email: '', fullName: '', reason: 'ok' });
    nested(element, 'email').describedby = 'consumer-help';
    await submit(element);

    const email = control(element, 'email') as HTMLInputElement;
    email.value = 'ada@example.com';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    await submit(element);

    expect(email.getAttribute('aria-describedby')).toBe('consumer-help');
  });

  it('keeps one error token when a single invalid field remains', async () => {
    // Two invalid fields, then one: the summary takes over that field's text, but the control stays
    // described by its own slot alone, so its description is not read twice.
    const element = mountForm({ email: '', fullName: '', reason: 'ok' });
    await submit(element);
    expect(control(element, 'email').getAttribute('aria-describedby')).toBe(
      errorId(element, 'email')
    );

    const fullName = control(element, 'fullName') as HTMLInputElement;
    fullName.value = 'Ada';
    fullName.dispatchEvent(new Event('input', { bubbles: true }));
    await submit(element);

    expect(control(element, 'email').getAttribute('aria-describedby')).toBe(
      errorId(element, 'email')
    );
  });
});

// `fieldErrorId` must stay validity-independent. The same id names a field's inline
// slot whether that field is currently valid, currently invalid, or has never been evaluated at
// all. If it read `isFieldInvalid`/validity, a field flipping from valid to invalid could get a
// different id than the one `aria-describedby` already points at, and the reference would go stale
// (the field header comment's own warning: "or aria-describedby goes stale").
describe('DeclarativeFormElement — fieldErrorId stays validity-independent', () => {
  it('returns the identical id for a field regardless of its current validity', async () => {
    const element = document.createElement(
      'sb-declarative-form-field-error-id-test'
    ) as ExposedFieldErrorIdForm;
    configure(element, {
      cancelLabel: 'Cancel',
      fields: [{ kind: 'input', label: 'Email', name: 'email' }],
      initialValues: { email: 'valid-already' },
      onFormCancel: vi.fn(),
      commit: vi.fn(),
      parse: (draft): FormSchemaResult<unknown> => ({ data: draft, success: true }),
      submitLabel: 'Save',
    });
    document.body.append(element);

    // Never evaluated (pristine) and provably valid (parse always succeeds here): fieldErrorId
    // does not consult `isFieldInvalid` at all, so both give the same string.
    const idWhilePristineAndValid = element.exposeFieldErrorId('email');
    expect(idWhilePristineAndValid).toMatch(/^declarative-form-\d+-email-error$/);

    // Flip the same instance's field to invalid and ask again: still identical.
    await configure(element, {
      cancelLabel: 'Cancel',
      fields: [{ kind: 'input', label: 'Email', name: 'email' }],
      initialValues: { email: '' },
      onFormCancel: vi.fn(),
      commit: vi.fn(),
      parse: (): FormSchemaResult<unknown> => ({
        error: { issues: [{ message: 'invalid', path: ['email'] }] },
        success: false,
      }),
      submitLabel: 'Save',
    });
    element
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const idWhileInvalid = element.exposeFieldErrorId('email');
    expect(idWhileInvalid).toBe(idWhilePristineAndValid);
  });

  it('pristine field with an invalid initial value shows no inline error; the field shows one after blur', () => {
    const element = document.createElement(
      'sb-declarative-form-field-error-id-test'
    ) as ExposedFieldErrorIdForm;
    configure(element, {
      cancelLabel: 'Cancel',
      fields: [
        { type: 'email', kind: 'input', label: 'Email', name: 'email' },
        { kind: 'input', label: 'Full name', name: 'fullName' },
      ],
      initialValues: { email: 'not-an-email', fullName: '' },
      onFormCancel: vi.fn(),
      commit: vi.fn(),
      parse: (draft): FormSchemaResult<unknown> => {
        const issues: { message: string; path: string[] }[] = [];
        if (!String(draft.email).includes('@')) {
          issues.push({ message: '', path: ['email'] });
        }
        if (draft.fullName === '') {
          issues.push({ message: '', path: ['fullName'] });
        }
        return issues.length > 0
          ? { error: { issues }, success: false }
          : { data: draft, success: true };
      },
      submitLabel: 'Save',
    });
    document.body.append(element);

    const email = element.querySelector<HTMLInputElement>('[name="email"] input')!;

    // Pristine: bad value present from the start, never touched, so no inline slot and no
    // aria-invalid.
    expect(element.querySelector(idSelector(errorId(element, 'email')))).toBeNull();
    expect(email.getAttribute('aria-invalid')).toBe('false');

    // Force both fields into the "2+ invalid" shape (so email's slot is the inline one, not the
    // summary) by submitting once, then blur email to exercise the live-validated path too.
    element
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    email.dispatchEvent(new Event('focusout', { bubbles: true }));

    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(element.querySelector(idSelector(errorId(element, 'email')))?.textContent?.trim()).toBe(
      'Email is not valid.'
    );
  });
});

// The nesting case this composer's `updateDraft` override handles. Delegating `kind: 'input'`/
// `'textarea'` to the `@statebloom/ui` primitives puts a second `FormAssociatedElement` around each
// native control, and its own inherited `clearValidation()` sweep fires (on the primitive's
// `#handleInput`) before this form's does. That sweep strips the `aria-invalid="true"` marker this
// form's base keys its describedby walk-back off, so without the override, editing an
// invalid-but-never-blurred field would remove its inline error slot while leaving
// `aria-describedby` pointing at the id that slot had. A dangling idref is silent everywhere except
// in a screen reader, which is the failure mode §5k Rule 3 warns is unobservable.
describe('DeclarativeFormElement — no dangling describedby after editing an invalid field', () => {
  it('drops the per-field token as soon as its slot stops rendering, without a blur or a re-submit', async () => {
    const element = mountForm({ email: '', fullName: '', reason: 'ok' });
    await submit(element);

    // Two invalid fields: each carries its own inline slot and its own token.
    expect(control(element, 'email').getAttribute('aria-describedby')).toBe(
      errorId(element, 'email')
    );

    // Type into `email` only. That clears email's submit-time error: slot and token together.
    const email = control(element, 'email') as HTMLInputElement;
    email.value = 'ada@example.com';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    await taskEnd();

    expect(element.querySelector(idSelector(errorId(element, 'email')))).toBeNull();
    expect(email.getAttribute('aria-describedby')).toBeNull();
    // `fullName` stays invalid, described by its own slot.
    expect(control(element, 'fullName').getAttribute('aria-describedby')).toBe(
      errorId(element, 'fullName')
    );
    expect(describedByText(element, 'fullName')).toBe('Full name is not valid.');
  });

  it('preserves a foreign describedby token through the same edit', async () => {
    const element = mountForm({ email: '', fullName: '', reason: 'ok' });
    nested(element, 'email').describedby = 'consumer-help';
    await submit(element);

    const email = control(element, 'email') as HTMLInputElement;
    email.value = 'ada@example.com';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    await taskEnd();

    expect(email.getAttribute('aria-describedby')).toBe('consumer-help');
  });
});

// Ids are per instance: two forms on one page that share field names must not share ids, or a
// label[for] / aria-describedby resolves to the first form's element.
describe('DeclarativeFormElement — instance-unique ids', () => {
  function mountPair(fieldName = 'priority'): ExposedFieldErrorIdForm {
    const element = document.createElement(
      'sb-declarative-form-field-error-id-test'
    ) as ExposedFieldErrorIdForm;
    configure(element, {
      cancelLabel: 'Cancel',
      fields: [
        {
          kind: 'select',
          label: 'Priority',
          name: fieldName,
          options: [{ label: 'a', value: 'a' }],
        },
        { kind: 'number', label: 'Qty', name: 'qty' },
        { kind: 'input', label: 'Title', name: 'title' },
      ],
      initialValues: { [fieldName]: 'a', qty: '1', title: '' },
      onFormCancel: vi.fn(),
      commit: vi.fn(),
      parse: (): FormSchemaResult<unknown> => ({
        error: {
          issues: [
            { message: 'bad', path: ['qty'] },
            { message: 'bad', path: ['title'] },
          ],
        },
        success: false,
      }),
      submitLabel: 'Save',
    });
    document.body.append(element);
    return element;
  }

  it('two mounted forms with the same field names keep unique ids', () => {
    const a = mountPair();
    const b = mountPair();
    submit(a);
    submit(b);

    const ids = [...document.querySelectorAll('[id]')].map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(summaryId(a)).not.toBe(summaryId(b));
    expect(errorId(a, 'qty')).not.toBe(errorId(b, 'qty'));
  });

  it("second form's select is labelled by its own label", () => {
    const a = mountPair();
    const b = mountPair();

    const selectB = b.querySelector<HTMLSelectElement>('select')!;
    expect(selectB.labels).toHaveLength(1);
    expect(selectB.labels![0]!.closest('sb-declarative-form-field-error-id-test')).toBe(b);
    expect(a.querySelector<HTMLSelectElement>('select')!.labels).toHaveLength(1);
    const numberB = b.querySelector<HTMLInputElement>('sb-number-input input')!;
    expect(numberB.labels).toHaveLength(1);
    expect(numberB.labels![0]!.closest('sb-declarative-form-field-error-id-test')).toBe(b);
  });

  it("each form's controls describe only their own form's error", () => {
    const a = mountPair();
    const b = mountPair();
    submit(a);
    submit(b);

    for (const form of [a, b]) {
      expect(control(form, 'qty').getAttribute('aria-describedby')).toBe(errorId(form, 'qty'));
      expect(form.querySelector(idSelector(errorId(form, 'qty')))).not.toBeNull();
    }
    expect(control(b, 'qty').getAttribute('aria-describedby')).not.toBe(errorId(a, 'qty'));
  });

  it('keeps every id stable across re-renders of one instance', async () => {
    const element = mountPair();
    const before = { error: errorId(element, 'qty'), summary: summaryId(element) };
    const selectId = element.querySelector('select')!.id;
    await submit(element);
    (control(element, 'qty') as HTMLInputElement).value = '5';
    control(element, 'qty').dispatchEvent(new Event('input', { bubbles: true }));
    await submit(element);

    expect(errorId(element, 'qty')).toBe(before.error);
    expect(summaryId(element)).toBe(before.summary);
    expect(element.querySelector('select')!.id).toBe(selectId);
  });

  it('yields a single valid describedby token for a field name with spaces and specials', () => {
    const element = mountPair('first name & "x"');
    const id = errorId(element, 'first name & "x"');
    expect(id).not.toMatch(/\s/);
    // The select control id is a single token too, so label[for] resolves.
    const select = element.querySelector<HTMLSelectElement>('select')!;
    expect(select.id).not.toMatch(/\s/);
    expect(select.labels).toHaveLength(1);
  });

  it('preserves a consumer describedby token alongside the instance-scoped error id', async () => {
    const a = mountPair();
    const b = mountPair();
    const host = b.querySelector('sb-number-input')!;
    host.describedby = 'consumer-help';
    submit(a);
    await submit(b);

    expect(control(b, 'qty').getAttribute('aria-describedby')).toBe(
      `${errorId(b, 'qty')} consumer-help`
    );
    // Another instance's token is foreign to this form and is kept, never treated as its own.
    host.describedby = `${errorId(a, 'qty')} consumer-help`;
    await submit(b);
    expect(control(b, 'qty').getAttribute('aria-describedby')).toBe(
      `${errorId(b, 'qty')} ${errorId(a, 'qty')} consumer-help`
    );
  });
});

// A field's control id and its error-slot id are different roles in one id space. `x-error`'s control
// must not take the id `x`'s error slot uses, or `aria-describedby` and `label[for]` resolve to the
// wrong element. Each pair below collides under a plain suffix scheme (`x` / `x-error`), a plain
// prefix scheme (`y` / `error-y`) or a naive escape (`a b` / `a%20b`). Both declaration orders run:
// a duplicate id resolves to whichever element comes first, so one order alone can hide it.
const collidingFields = [
  { kind: 'number', label: 'X error', name: 'x-error' },
  { kind: 'number', label: 'X', name: 'x' },
  { kind: 'input', label: 'Y', name: 'y' },
  { kind: 'number', label: 'Error Y', name: 'error-y' },
  { kind: 'number', label: 'Spaced', name: 'a b' },
  { kind: 'number', label: 'Escaped', name: 'a%20b' },
] as const;

describe.each([
  ['declared in order', collidingFields],
  ['declared in reverse', [...collidingFields].reverse()],
])(
  'DeclarativeFormElement — ids never collide across fields and roles, %s',
  async (_order, fields) => {
    async function mountColliding(): Promise<ExposedFieldErrorIdForm> {
      const element = document.createElement(
        'sb-declarative-form-field-error-id-test'
      ) as ExposedFieldErrorIdForm;
      configure(element, {
        cancelLabel: 'Cancel',
        fields: [...fields],
        initialValues: Object.fromEntries(fields.map((field) => [field.name, ''])),
        onFormCancel: vi.fn(),
        commit: vi.fn(),
        parse: (draft): FormSchemaResult<unknown> => {
          const issues = Object.keys(draft).map((name) => ({ message: '', path: [name] }));
          return { error: { issues }, success: false };
        },
        submitLabel: 'Save',
      });
      document.body.append(element);
      await submit(element);
      return element;
    }

    it('renders no duplicate id', async () => {
      const element = await mountColliding();
      const ids = [...element.querySelectorAll('[id]')].map((node) => node.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const field of fields) {
        expect(errorId(element, field.name)).not.toMatch(/\s/u);
      }
    });

    it("each control's aria-describedby resolves to its own field's error slot", async () => {
      const element = await mountColliding();
      for (const field of fields) {
        const tokens = (control(element, field.name).getAttribute('aria-describedby') ?? '')
          .split(/\s+/u)
          .filter(Boolean);
        expect(tokens).toEqual([errorId(element, field.name)]);
        const target = document.getElementById(tokens[0]!);
        expect(target?.tagName).toBe('P');
        expect(target?.textContent?.trim()).toBe(`${field.label} is not valid.`);
      }
    });

    it("each label[for] resolves to its own field's control", async () => {
      const element = await mountColliding();
      for (const field of fields.filter((candidate) => candidate.kind === 'number')) {
        // The filter above leaves `kind: 'number'` fields, which render a raw `<input>`.
        const native = control(element, field.name) as HTMLInputElement;
        expect([...native.labels!].map((label) => label.textContent?.trim())).toEqual([
          field.label,
        ]);
        expect(document.getElementById(native.id)).toBe(native);
      }
    });
  }
);

describe('DeclarativeFormElement — field hints', () => {
  const fields: readonly DeclarativeField[] = [
    { hint: 'About input', kind: 'input', label: 'Input', name: 'input' },
    { hint: 'About textarea', kind: 'textarea', label: 'Textarea', name: 'textarea' },
    { hint: 'About number', kind: 'number', label: 'Number', name: 'number' },
    { hint: 'About select', kind: 'select', label: 'Select', name: 'select', options: [] },
    { hint: 'About checkbox', kind: 'checkbox', label: 'Checkbox', name: 'checkbox' },
    {
      hint: 'About checkboxes',
      kind: 'checkboxes',
      label: 'Checkboxes',
      name: 'checkboxes',
      options: [{ label: 'One', value: 'one' }],
    },
  ];

  function mountHinted(configured: readonly DeclarativeField[]): {
    configuration: FormTestOptions;
    element: DeclarativeFormElement;
  } {
    const element = document.createElement(
      'sb-declarative-form-field-error-id-test'
    ) as ExposedFieldErrorIdForm;
    const configuration: FormTestOptions = {
      cancelLabel: 'Cancel',
      fields: configured,
      initialValues: {},
      onFormCancel: vi.fn(),
      commit: vi.fn(),
      parse: () => ({
        error: { issues: configured.map(({ name }) => ({ message: 'Wrong.', path: [name] })) },
        success: false,
      }),
      submitLabel: 'Save',
    };
    configure(element, configuration);
    document.body.append(element);
    return { configuration, element };
  }

  it('describes every kind of control by its hint, with and without an error', async () => {
    const { element } = mountHinted(fields);
    await taskEnd();
    for (const { hint, name } of fields) {
      expect(describedByText(element, name)).toBe(hint);
    }

    await submit(element);

    for (const { hint, name } of fields) {
      expect(describedByText(element, name)).toBe(`Wrong. | ${hint}`);
    }
  });

  it('keeps the error described when a hint is added or removed while it shows', async () => {
    const plain: DeclarativeField = { kind: 'input', label: 'Email', name: 'email' };
    const { configuration, element } = mountHinted([plain]);
    await submit(element);

    await configure(element, { ...configuration, fields: [{ ...plain, hint: 'Work address' }] });
    await submit(element);
    expect(describedByText(element, 'email')).toBe('Wrong. | Work address');

    await configure(element, { ...configuration, fields: [{ ...plain, hint: 'Home address' }] });
    await taskEnd();
    expect(describedByText(element, 'email')).toContain('Home address');

    await configure(element, { ...configuration, fields: [plain] });
    await submit(element);
    expect(describedByText(element, 'email')).toBe('Wrong.');
  });
});
