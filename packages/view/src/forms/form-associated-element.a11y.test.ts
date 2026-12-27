// a11y/behavior coverage for the FormAssociatedElement base, through a self-contained probe subclass:
// every invalid field marked simultaneously, the alert, and the :state(loading) / :state(readonly)
// bare-presence attributes. Uses plain DOM and native events because `@testing-library/dom` is not a
// dependency of this package. Concrete domain subclasses (and their i18n-routed message text) belong
// to the consuming application's tests.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { html } from 'lit-html';
import { defineElement } from '../define-element.js';
import { FormAssociatedElement, type FormSchemaResult } from './form-associated-element.js';
import type { FormSchemaIssue } from '../messages.js';
import { formErrorSummary } from './form-error-summary.js';

/** Let queued microtasks (the async `handleSubmit`) and the render settle. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function submit(form: HTMLFormElement): void {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

function typeInto(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

// Every invalid field is reported in one submit, not one issue per submit. A minimal two-field fixture
// checks this without depending on a real domain schema producing 2+ issues at once.
interface TwoFieldConfig {
  onSave: (data: TwoFieldDraft) => Promise<void> | void;
}
interface TwoFieldDraft {
  a: string;
  b: string;
}

class TwoFieldFormElement extends FormAssociatedElement<
  TwoFieldConfig,
  TwoFieldDraft,
  TwoFieldDraft
> {
  public override configure(configuration: TwoFieldConfig): void {
    super.configure(configuration);
  }
  protected commitValue(value: TwoFieldDraft, configuration: TwoFieldConfig): Promise<void> | void {
    return configuration.onSave(value);
  }

  protected createDraft(): TwoFieldDraft {
    return { a: '', b: '' };
  }

  protected fieldLabel(field: string): string {
    return field === 'a' ? 'Field A' : 'Field B';
  }

  protected parseDraft(draft: TwoFieldDraft): FormSchemaResult<TwoFieldDraft> {
    const issues: FormSchemaIssue[] = [];
    if (!draft.a) {
      issues.push({ message: '', path: ['a'] });
    }
    if (!draft.b) {
      issues.push({ message: '', path: ['b'] });
    }
    return issues.length > 0
      ? { error: { issues }, success: false }
      : { data: draft, success: true };
  }

  protected template() {
    // Wires `fieldErrorEntries()` straight into `formErrorSummary()` (the intended pairing) alongside
    // the single-message `validationSummary()`, so both channels are exercised by the same fixture.
    return html`
      <form @submit=${this.handleSubmit}>
        ${this.validationSummary()}
        ${formErrorSummary({
          errors: this.fieldErrorEntries().map(({ field, message }) => ({
            fieldId: field,
            label: this.fieldLabel(field),
            message,
          })),
          id: 'two-field-error-summary',
        })}
        <input
          aria-invalid=${this.isFieldInvalid('a') ? 'true' : 'false'}
          id="a"
          name="a"
          .value=${this.draft.a}
          @input=${(event: Event) =>
            this.updateDraft({ a: (event.currentTarget as HTMLInputElement).value })}
        />
        <input
          aria-invalid=${this.isFieldInvalid('b') ? 'true' : 'false'}
          id="b"
          name="b"
          .value=${this.draft.b}
          @input=${(event: Event) =>
            this.updateDraft({ b: (event.currentTarget as HTMLInputElement).value })}
        />
        <button type="submit">Save</button>
      </form>
    `;
  }

  // Test-only public wrapper: `fieldErrorEntries` is `protected` on the base class (a real subclass
  // reads it from its own template, never from outside), so this probe exposes it for the test to
  // assert against directly, in addition to the rendered `formErrorSummary()` output above.
  public testSummaryId(): string {
    return this.validationSummaryId;
  }

  public testFieldErrorEntries(): ReadonlyArray<{ field: string; message: string }> {
    return this.fieldErrorEntries();
  }
}
defineElement('sb-two-field-form-test', TwoFieldFormElement);

function mountTwoField(config: TwoFieldConfig): TwoFieldFormElement {
  const element = document.createElement('sb-two-field-form-test') as TwoFieldFormElement;
  document.body.append(element);
  element.configure(config);
  return element;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('FormAssociatedElement — multi-issue reporting', () => {
  it('marks every invalid field simultaneously, not just the first', () => {
    const element = mountTwoField({ onSave: vi.fn() });

    submit(element.querySelector('form')!);

    const fieldA = element.querySelector('input[name="a"]')!;
    const fieldB = element.querySelector('input[name="b"]')!;
    expect(fieldA.getAttribute('aria-invalid')).toBe('true');
    expect(fieldB.getAttribute('aria-invalid')).toBe('true');
    expect(element.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('an edit clears only the edited field’s error; the other keeps it and the summary names it', () => {
    const element = mountTwoField({ onSave: vi.fn() });
    submit(element.querySelector('form')!);

    typeInto(element.querySelector('input[name="a"]')!, 'x');

    expect(element.testFieldErrorEntries().map((entry) => entry.field)).toEqual(['b']);
    expect(element.querySelector('input[name="a"]')!.getAttribute('aria-invalid')).toBe('false');
    expect(element.querySelector('input[name="b"]')!.getAttribute('aria-invalid')).toBe('true');
    expect(element.querySelector('[role="alert"]')!.textContent!.trim()).toBe(
      'Field B is not valid.'
    );
  });

  it('clears both fields together once the draft becomes valid and is resubmitted', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const element = mountTwoField({ onSave });
    const form = (): HTMLFormElement => element.querySelector('form')!;

    submit(form());
    expect(element.querySelector('input[name="a"]')!.getAttribute('aria-invalid')).toBe('true');

    typeInto(element.querySelector('input[name="a"]')!, 'x');
    typeInto(element.querySelector('input[name="b"]')!, 'y');
    submit(form());

    await flush();
    expect(onSave).toHaveBeenCalledWith({ a: 'x', b: 'y' });
    expect(element.querySelector('input[name="a"]')!.getAttribute('aria-invalid')).toBe('false');
    expect(element.querySelector('input[name="b"]')!.getAttribute('aria-invalid')).toBe('false');
  });
});

// fieldErrorEntries() is the base accessor that feeds formErrorSummary()'s `errors` option. These
// check both that the accessor reports every invalid field (not just the first) and that the
// template above, which wires it into a real formErrorSummary() render, ends up with one
// focus-to-field link per invalid field and correct aria-describedby wiring to the offending inputs.
describe('FormAssociatedElement — fieldErrorEntries() + formErrorSummary() wiring', () => {
  it('fieldErrorEntries() reports both invalid fields, not just the first', () => {
    const element = mountTwoField({ onSave: vi.fn() });

    submit(element.querySelector('form')!);

    expect(element.testFieldErrorEntries()).toEqual([
      { field: 'a', message: 'Field A is not valid.' },
      { field: 'b', message: 'Field B is not valid.' },
    ]);
  });

  it('fieldErrorEntries() is empty before any submit attempt', () => {
    const element = mountTwoField({ onSave: vi.fn() });

    expect(element.testFieldErrorEntries()).toEqual([]);
  });

  it('renders a formErrorSummary() with one focus-to-field link per invalid field', () => {
    const element = mountTwoField({ onSave: vi.fn() });

    submit(element.querySelector('form')!);

    const summary = element.querySelector('#two-field-error-summary')!;
    expect(summary.getAttribute('role')).toBe('alert');
    const links = [...summary.querySelectorAll<HTMLAnchorElement>('a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['#a', '#b']);
  });

  it('each invalid input carries aria-describedby pointing at the shared validation-error id', () => {
    const element = mountTwoField({ onSave: vi.fn() });

    submit(element.querySelector('form')!);

    expect(element.querySelector('input#a')!.getAttribute('aria-describedby')).toBe(
      element.testSummaryId()
    );
    expect(element.querySelector('input#b')!.getAttribute('aria-describedby')).toBe(
      element.testSummaryId()
    );
  });

  it('gives each instance its own summary id, rendered once and stable across re-renders', () => {
    const a = mountTwoField({ onSave: vi.fn() });
    const b = mountTwoField({ onSave: vi.fn() });
    submit(a.querySelector('form')!);
    submit(b.querySelector('form')!);
    const idA = a.testSummaryId();

    expect(idA).not.toBe(b.testSummaryId());
    for (const form of [a, b]) {
      // A hidden copy of the summary: VoiceOver leaves out a description that is an alert (#454).
      const description = document.getElementById(form.testSummaryId())!;
      const summary = form.querySelector('[role="alert"]')!;
      expect(description.hidden).toBe(true);
      expect(description.closest('[role="alert"]')).toBeNull();
      expect(description.textContent!.trim()).toBe(summary.textContent!.trim());
      expect(form.querySelector('input[name="a"]')!.getAttribute('aria-describedby')).toBe(
        form.testSummaryId()
      );
    }
    const ids = [...document.querySelectorAll('[id]')]
      .map((node) => node.id)
      .filter((id) => id === idA);
    expect(ids).toHaveLength(1);

    typeInto(a.querySelector('input[name="a"]')!, 'x');
    submit(a.querySelector('form')!);
    expect(a.testSummaryId()).toBe(idA);
  });

  it('clears the rendered summary once the draft becomes valid and is resubmitted', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const element = mountTwoField({ onSave });
    submit(element.querySelector('form')!);
    expect(element.querySelector('#two-field-error-summary')).not.toBeNull();

    typeInto(element.querySelector('input[name="a"]')!, 'x');
    typeInto(element.querySelector('input[name="b"]')!, 'y');
    submit(element.querySelector('form')!);
    await flush();

    expect(element.testFieldErrorEntries()).toEqual([]);
    expect(element.querySelector('#two-field-error-summary')).toBeNull();
  });
});

describe('FormAssociatedElement — :state(loading)/:state(readonly)', () => {
  it('sets :state(loading) while the submit is in flight, and clears it after', async () => {
    let resolveSave: () => void = () => {};
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const element = mountTwoField({ onSave });

    typeInto(element.querySelector('input[name="a"]')!, 'x');
    typeInto(element.querySelector('input[name="b"]')!, 'y');
    expect(element.matches(':state(loading)')).toBe(false);
    submit(element.querySelector('form')!);

    await flush();
    expect(element.matches(':state(loading)')).toBe(true);

    resolveSave();
    await flush();
    expect(element.matches(':state(loading)')).toBe(false);
  });

  it('sets :state(readonly) when readOnly is set, and clears it when unset', () => {
    const element = mountTwoField({ onSave: vi.fn() });

    expect(element.matches(':state(readonly)')).toBe(false);
    element.readOnly = true;
    expect(element.matches(':state(readonly)')).toBe(true);
    element.readOnly = false;
    expect(element.matches(':state(readonly)')).toBe(false);
  });
});

// Live per-field validation ("reward early, punish late"): a field opted into `liveValidatedFields()`
// stays silent while first typed, validates on blur, then re-validates on every input once it has been
// touched, so its error clears as it's fixed. Fields not opted in validate on submit only.
// `a` here validates like an email (must contain `@`); `b` stays required and submit-only.
class LiveFieldFormElement extends TwoFieldFormElement {
  protected override liveValidatedFields(): readonly string[] {
    return ['a'];
  }

  protected override parseDraft(draft: TwoFieldDraft): FormSchemaResult<TwoFieldDraft> {
    const issues: FormSchemaIssue[] = [];
    if (!draft.a.includes('@')) {
      issues.push({ message: 'invalid', path: ['a'] });
    }
    if (!draft.b) {
      issues.push({ message: 'required', path: ['b'] });
    }
    return issues.length > 0
      ? { error: { issues }, success: false }
      : { data: draft, success: true };
  }
}
defineElement('sb-live-field-form-test', LiveFieldFormElement);

function mountLive(): LiveFieldFormElement {
  const element = document.createElement('sb-live-field-form-test') as LiveFieldFormElement;
  document.body.append(element);
  element.configure({ onSave: vi.fn() });
  return element;
}

const blur = (input: HTMLInputElement): void =>
  void input.dispatchEvent(new Event('focusout', { bubbles: true }));

describe('FormAssociatedElement — live per-field validation (reward early, punish late)', () => {
  it('stays silent while a live field is first typed, before any blur (punish late)', () => {
    const element = mountLive();
    const a = element.querySelector<HTMLInputElement>('#a')!;
    typeInto(a, 'jane'); // invalid (no @) but never blurred: no error mid-typing
    expect(element.testFieldErrorEntries()).toEqual([]);
    expect(a.getAttribute('aria-invalid')).toBe('false');
  });

  it('validates a live field on blur and surfaces its error (reward early: on blur)', () => {
    const element = mountLive();
    const a = element.querySelector<HTMLInputElement>('#a')!;
    typeInto(a, 'jane');
    blur(a);
    expect(element.testFieldErrorEntries().map((entry) => entry.field)).toEqual(['a']);
    expect(element.querySelector<HTMLInputElement>('#a')!.getAttribute('aria-invalid')).toBe(
      'true'
    );
  });

  it('re-validates live once touched, clearing the error as the field is fixed (reward early)', () => {
    const element = mountLive();
    let a = element.querySelector<HTMLInputElement>('#a')!;
    typeInto(a, 'jane');
    blur(a); // errored, so `a` is touched and validates live from here
    expect(element.testFieldErrorEntries().map((entry) => entry.field)).toEqual(['a']);

    a = element.querySelector<HTMLInputElement>('#a')!;
    typeInto(a, 'jane@x'); // valid: the error clears live, without re-blur
    expect(element.testFieldErrorEntries()).toEqual([]);

    a = element.querySelector<HTMLInputElement>('#a')!;
    typeInto(a, 'jane'); // invalid again: the error returns live
    expect(element.testFieldErrorEntries().map((entry) => entry.field)).toEqual(['a']);
  });

  // A blur during a pointer press inside the form waits for the press to end, so the summary it
  // renders cannot move the pressed button before its release (the real-browser half is
  // `packages/ui/src/forms/declarative-form-element.browser.test.ts`). These pin the ways it ends.
  const press = (target: Element, type: string): void =>
    void target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
  const errorFields = (element: LiveFieldFormElement): string[] =>
    element.testFieldErrorEntries().map((entry) => entry.field);

  it('a blur during a press renders its error on the click the press produces', () => {
    const element = mountLive();
    const a = element.querySelector<HTMLInputElement>('#a')!;
    const button = element.querySelector('button')!;
    typeInto(a, 'jane');

    press(button, 'pointerdown');
    blur(a);
    expect(errorFields(element)).toEqual([]);
    expect(element.querySelector('[role="alert"]')).toBeNull();

    press(button, 'pointerup');
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(errorFields(element)).toEqual(['a']);
  });

  it('a cancelled press renders the waiting error at once', () => {
    const element = mountLive();
    const a = element.querySelector<HTMLInputElement>('#a')!;
    typeInto(a, 'jane');

    press(element.querySelector('button')!, 'pointerdown');
    blur(a);
    press(document.body, 'pointercancel');

    expect(errorFields(element)).toEqual(['a']);
  });

  it('a press released outside the form renders the waiting error after the release', async () => {
    const element = mountLive();
    const a = element.querySelector<HTMLInputElement>('#a')!;
    typeInto(a, 'jane');

    press(element.querySelector('button')!, 'pointerdown');
    blur(a);
    press(document.body, 'pointerup');
    await flush();

    expect(errorFields(element)).toEqual(['a']);
  });

  it('a press whose release never arrives stops deferring at the next blur', () => {
    const element = mountLive();
    const a = element.querySelector<HTMLInputElement>('#a')!;
    const b = element.querySelector<HTMLInputElement>('#b')!;
    typeInto(a, 'jane');

    press(element.querySelector('button')!, 'pointerdown');
    blur(a);
    blur(b);

    expect(errorFields(element)).toEqual(['a']);
  });

  it('does not live-validate a field that has not opted in (b stays submit-only)', () => {
    const element = mountLive();
    const b = element.querySelector<HTMLInputElement>('#b')!;
    blur(b); // b is empty/invalid but not in liveValidatedFields(): no error on blur
    expect(element.testFieldErrorEntries()).toEqual([]);
  });
});
