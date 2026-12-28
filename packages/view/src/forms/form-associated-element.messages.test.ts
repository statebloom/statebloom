// The text of `FormAssociatedElement`: where the validation messages come from, and what the message of
// an issue does.
import { afterEach, describe, expect, it } from 'vitest';
import { html } from 'lit-html';
import { defineElement } from '../define-element.js';
import { provideMessages, type FormMessages, type FormSchemaIssue } from '../messages.js';
import { FormAssociatedElement, type FormSchemaResult } from './form-associated-element.js';

// A probe that fails every parse with its configured issues: by default one field without text, so a
// submit shows the `invalid` message.
interface ProbeConfig {
  fails?: Error;
  issues?: () => readonly FormSchemaIssue[];
  live?: boolean;
}

class MessagesProbeFormElement extends FormAssociatedElement<
  ProbeConfig,
  { x: string },
  { x: string }
> {
  public override configure(configuration: ProbeConfig): void {
    super.configure(configuration);
  }
  protected commitValue(): void {
    throw this.currentConfiguration.fails;
  }
  protected createDraft(): { x: string } {
    return { x: '' };
  }
  protected fieldLabel(): string {
    return 'Widget';
  }
  protected parseDraft(): FormSchemaResult<{ x: string }> {
    const { fails, issues: configured } = this.currentConfiguration;
    if (fails !== undefined) return { data: { x: '' }, success: true };
    const issues = configured?.() ?? [{ message: '', path: ['x'] }];
    return { error: { issues }, success: false };
  }
  protected override liveValidatedFields(): readonly string[] {
    return this.currentConfiguration.live === true ? ['x'] : [];
  }
  protected override fieldErrorId(): string {
    return `probe-error-${this.instanceSeq}`;
  }
  protected template() {
    return html`
      <form novalidate @submit=${this.handleSubmit}>
        ${this.validationSummary()}
        <input name="x" />
        <span class="field-error">${this.fieldError('x')}</span>
        <button type="submit">Save</button>
      </form>
    `;
  }
}
defineElement('sb-messages-probe-form', MessagesProbeFormElement);

function mountProbe(configuration: ProbeConfig = {}): MessagesProbeFormElement {
  const element = document.createElement('sb-messages-probe-form') as MessagesProbeFormElement;
  document.body.append(element);
  element.configure(configuration);
  return element;
}

function alertText(element: HTMLElement): string {
  return element.querySelector('[role="alert"]')?.textContent?.trim() ?? '';
}

function submit(element: HTMLElement): void {
  element
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

function inlineText(element: HTMLElement): string {
  return element.querySelector('.field-error')!.textContent!.trim();
}

const spanish: FormMessages = {
  invalid: (field, issue) => issue.message || `¡${field} no es válido!`,
  saveFailed: 'No se guardó.',
  validationSummary: 'Revise los campos.',
};

afterEach(() => {
  document.body.replaceChildren();
  provideMessages(undefined);
});

describe('FormAssociatedElement text', () => {
  it('is English, then the translation, then the messages of the element', () => {
    const element = mountProbe();
    submit(element);
    // Single invalid field ⇒ the summary is that field's `invalid` message.
    expect(alertText(element)).toBe('Widget is not valid.');
    provideMessages(() => ({ form: spanish }));
    expect(alertText(element)).toBe('¡Widget no es válido!');
    expect(inlineText(element)).toBe('¡Widget no es válido!');
    element.messages = { invalid: (field) => `${field}?` };
    expect(alertText(element)).toBe('Widget?');
  });

  it('asks parseDraft again for the text of its issues in a new language', () => {
    let language = 'en';
    const element = mountProbe({
      issues: () => [
        { message: language === 'es' ? 'Las fechas no cuadran.' : 'The dates differ.', path: [] },
        { message: language === 'es' ? 'Falta.' : 'Missing.', path: ['x'] },
      ],
    });
    submit(element);
    expect([alertText(element), inlineText(element)]).toEqual(['The dates differ.', 'Missing.']);
    language = 'es';
    provideMessages(() => ({ form: spanish }));
    expect([alertText(element), inlineText(element)]).toEqual(['Las fechas no cuadran.', 'Falta.']);
  });

  it('shows no error for a new language alone', () => {
    const element = mountProbe();
    provideMessages(() => ({ form: spanish }));
    expect(alertText(element)).toBe('');
    expect(element.checkValidity()).toBe(true);
  });

  it('translates a failed save that said nothing', async () => {
    const element = mountProbe({ fails: new Error('offline') });
    submit(element);
    await expect
      .poll(() => alertText(element))
      .toBe('Changes were not saved. Review the form and try again.');
    provideMessages(() => ({ form: spanish }));
    expect(alertText(element)).toBe('No se guardó.');
  });
});

describe('parse issue messages', () => {
  it("shows a field issue's message", () => {
    const element = mountProbe({
      issues: () => [{ message: 'Enter at least 3 characters.', path: ['x'] }],
    });

    submit(element);

    expect(alertText(element)).toBe('Enter at least 3 characters.');
  });

  it("shows a form-level issue's message in the summary, above the field messages", () => {
    const element = mountProbe({
      issues: () => [
        { message: 'The end date is before the start date.', path: [] },
        { message: 'Enter a date.', path: ['x'] },
      ],
    });

    submit(element);

    expect(alertText(element)).toBe('The end date is before the start date.');
    expect(inlineText(element)).toBe('Enter a date.');
  });

  it('falls back to the generic summary for a form-level issue without text', () => {
    const element = mountProbe({ issues: () => [{ message: '', path: [] }] });

    submit(element);

    expect(alertText(element)).toBe('Review the highlighted fields.');
  });

  it('keeps the form-level message while a live field is re-validated on blur', () => {
    const element = mountProbe({
      issues: () => [
        { message: 'The two addresses differ.', path: [] },
        { message: 'Enter an address.', path: ['x'] },
      ],
      live: true,
    });
    submit(element);

    element.querySelector('input')!.dispatchEvent(new Event('focusout', { bubbles: true }));

    expect(alertText(element)).toBe('The two addresses differ.');
    expect(inlineText(element)).toBe('Enter an address.');
  });

  it('hands field and form-level issues to a configured provider', () => {
    provideMessages(() => ({
      form: {
        ...spanish,
        invalid: (field, issue) => `[${field}|${issue.path.join('.')}|${issue.message}]`,
      },
    }));
    const element = mountProbe({
      issues: () => [
        { message: 'range', path: [] },
        { message: 'short', path: ['x'] },
      ],
    });

    submit(element);

    expect(alertText(element)).toBe('[||range]');
    expect(inlineText(element)).toBe('[Widget|x|short]');
  });
});
