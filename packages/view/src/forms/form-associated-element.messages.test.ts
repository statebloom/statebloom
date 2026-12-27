// The i18n seams: `messages()` (English default, or a host-configured provider via
// `configureDefaultFormMessages`) and `refreshMountedForms()` (re-render every mounted form). This
// suite covers the package side of those seams; that a real subclass re-renders on a live locale
// change is for the consuming application to check.
import { afterEach, describe, expect, it } from 'vitest';
import { html } from 'lit-html';
import { defineElement } from '../define-element.js';
import { FormAssociatedElement, type FormSchemaResult } from './form-associated-element.js';
import {
  configureDefaultFormMessages,
  refreshMountedForms,
  type FormSchemaIssue,
} from './form-messages.js';

// A probe that fails every parse with its configured issues (by default, one field without text), so a submit drives `messages().invalid(...)` into the alert,
// and a template that reads a module-level label so `refreshMountedForms()` has an observable effect.
let externalLabel = 'initial';

interface ProbeConfig {
  issues?: readonly FormSchemaIssue[];
  live?: boolean;
}

class MessagesProbeFormElement extends FormAssociatedElement<
  ProbeConfig,
  { x: string },
  { x: string }
> {
  protected commitValue(): void {}
  protected createDraft(): { x: string } {
    return { x: '' };
  }
  protected fieldLabel(): string {
    return 'Widget';
  }
  protected parseDraft(): FormSchemaResult<{ x: string }> {
    const issues = this.currentConfiguration.issues ?? [{ message: '', path: ['x'] }];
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
      <form @submit=${this.handleSubmit}>
        ${this.validationSummary()}
        <input name="x" />
        <span class="field-error">${this.fieldError('x')}</span>
        <span class="external">${externalLabel}</span>
        <button type="submit">Save</button>
      </form>
    `;
  }
}
defineElement('sb-messages-probe-form', MessagesProbeFormElement);

function mountProbe(configuration: ProbeConfig = {}): MessagesProbeFormElement {
  const element = document.createElement('sb-messages-probe-form') as MessagesProbeFormElement;
  document.body.append(element);
  element.configuration = configuration;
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

afterEach(() => {
  document.body.replaceChildren();
  configureDefaultFormMessages(undefined); // restore the built-in English default between tests
  externalLabel = 'initial';
});

describe('FormAssociatedElement.messages() — default + provider', () => {
  it('uses the built-in English default when no provider is configured', () => {
    const element = mountProbe();

    element
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    // Single invalid field ⇒ the summary is that field's `invalid(...)` message.
    expect(alertText(element)).toBe('Widget is not valid.');
  });

  it('routes through a host-configured provider (this is how an application injects i18n)', () => {
    configureDefaultFormMessages(() => ({
      invalid: (field) => `¡${field} no es válido!`,
      saveFailed: 'no se guardó',
      validationSummary: 'revisar',
    }));
    const element = mountProbe();

    element
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(alertText(element)).toBe('¡Widget no es válido!');
  });

  it('reads the provider fresh on each validation, so a provider swap takes effect immediately', () => {
    let locale = 'en';
    configureDefaultFormMessages(() => ({
      invalid: (field) => (locale === 'es' ? `${field} inválido` : `${field} is not valid.`),
      saveFailed: 'x',
      validationSummary: 'y',
    }));
    const element = mountProbe();
    const form = (): HTMLFormElement => element.querySelector('form')!;

    form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(alertText(element)).toBe('Widget is not valid.');

    locale = 'es';
    form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(alertText(element)).toBe('Widget inválido');
  });
});

describe('parse issue messages', () => {
  it("shows a field issue's message", () => {
    const element = mountProbe({
      issues: [{ message: 'Enter at least 3 characters.', path: ['x'] }],
    });

    submit(element);

    expect(alertText(element)).toBe('Enter at least 3 characters.');
  });

  it("shows a form-level issue's message in the summary, above the field messages", () => {
    const element = mountProbe({
      issues: [
        { message: 'The end date is before the start date.', path: [] },
        { message: 'Enter a date.', path: ['x'] },
      ],
    });

    submit(element);

    expect(alertText(element)).toBe('The end date is before the start date.');
    expect(inlineText(element)).toBe('Enter a date.');
  });

  it('falls back to the generic summary for a form-level issue without text', () => {
    const element = mountProbe({ issues: [{ message: '', path: [] }] });

    submit(element);

    expect(alertText(element)).toBe('Review the highlighted fields.');
  });

  it('keeps the form-level message while a live field is re-validated on blur', () => {
    const element = mountProbe({
      issues: [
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
    configureDefaultFormMessages(() => ({
      invalid: (field, issue) => `[${field}|${issue.path.join('.')}|${issue.message}]`,
      saveFailed: 'x',
      validationSummary: 'y',
    }));
    const element = mountProbe({
      issues: [
        { message: 'range', path: [] },
        { message: 'short', path: ['x'] },
      ],
    });

    submit(element);

    expect(alertText(element)).toBe('[||range]');
    expect(inlineText(element)).toBe('[Widget|x|short]');
  });
});

describe('refreshMountedForms() — locale-change re-render seam', () => {
  it('re-renders every mounted form (the replacement for the per-element languageChanged subscription)', () => {
    const first = mountProbe();
    const second = mountProbe();
    expect(first.querySelector('.external')!.textContent).toBe('initial');
    expect(second.querySelector('.external')!.textContent).toBe('initial');

    externalLabel = 'switched';
    refreshMountedForms();

    expect(first.querySelector('.external')!.textContent).toBe('switched');
    expect(second.querySelector('.external')!.textContent).toBe('switched');
  });

  it('does not re-render (or throw on) a form that has been disconnected', () => {
    const element = mountProbe();
    expect(element.querySelector('.external')!.textContent).toBe('initial');
    element.remove(); // disconnectedCallback removes it from the registry

    externalLabel = 'switched';
    expect(() => refreshMountedForms()).not.toThrow();
    // A disconnected element keeps its last-rendered DOM: it is not in the mounted registry.
    expect(element.querySelector('.external')!.textContent).toBe('initial');
  });
});
