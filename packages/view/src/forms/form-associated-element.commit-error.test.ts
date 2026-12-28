// A failed commit reaches `commitFailed` with the original thrown object, which may return issues to
// show instead of the generic save-failed string, so a server field error (409/422) can reach the
// field it names.
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html, type TemplateResult } from 'lit-html';
import { defineElement } from '../define-element.js';
import { FormAssociatedElement, type FormSchemaResult } from './form-associated-element.js';
import type { FormSchemaIssue } from '../messages.js';

interface TitleDraft {
  title: string;
}

class FieldError extends Error {
  public constructor(
    public readonly field: string,
    message: string
  ) {
    super(message);
  }
}

class CommitErrorProbe extends FormAssociatedElement<TitleDraft, TitleDraft, TitleDraft> {
  public override configure(configuration: TitleDraft): void {
    super.configure(configuration);
  }
  public failure: unknown = new Error('offline');
  public mapFailure: ((error: unknown) => readonly FormSchemaIssue[] | void) | undefined;
  public readonly observed: unknown[] = [];

  public submitNow(): Promise<void> {
    return this.handleSubmit(new Event('submit', { cancelable: true }));
  }

  public get draftTitle(): string {
    return this.draft.title;
  }

  protected commitValue(): Promise<void> {
    return Promise.reject(this.failure);
  }

  protected override commitFailed(
    error: unknown,
    configuration: TitleDraft
  ): readonly FormSchemaIssue[] | void {
    this.observed.push(error);
    return this.mapFailure === undefined
      ? super.commitFailed(error, configuration)
      : this.mapFailure(error);
  }

  protected createDraft(configuration: TitleDraft): TitleDraft {
    return { ...configuration };
  }

  protected fieldLabel(field: string): string {
    return field;
  }

  protected parseDraft(draft: TitleDraft): FormSchemaResult<TitleDraft> {
    return { data: draft, success: true };
  }

  protected template(): TemplateResult {
    return html`${this.validationSummary()}<input name="title" .value=${this.draft.title} />`;
  }
}
defineElement('sb-commit-error-probe', CommitErrorProbe);

function mount(element: CommitErrorProbe): CommitErrorProbe {
  document.body.append(element);
  element.configure({ title: 'Launch plan' });
  return element;
}

const summaryText = (element: HTMLElement): string =>
  element.querySelector('[role="alert"]')?.textContent?.trim() ?? '';

afterEach(() => {
  document.body.replaceChildren();
});

describe('FormAssociatedElement — commit failures', () => {
  it('a field issue from a failed commit marks the field, shows its message, keeps the draft', async () => {
    const element = mount(new CommitErrorProbe());
    element.failure = new FieldError('title', 'Title already used in this project');
    element.mapFailure = (error) =>
      error instanceof FieldError ? [{ message: error.message, path: [error.field] }] : undefined;

    await element.submitNow();

    const input = element.querySelector('input[name="title"]')!;
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(summaryText(element)).toBe('Title already used in this project');
    expect(element.draftTitle).toBe('Launch plan');
  });

  it('a form-level issue from a failed commit shows its message in the summary', async () => {
    const element = mount(new CommitErrorProbe());
    element.mapFailure = () => [{ message: 'This task was changed by someone else.', path: [] }];

    await element.submitNow();

    expect(summaryText(element)).toBe('This task was changed by someone else.');
    expect(element.querySelector('input[name="title"]')!.hasAttribute('aria-invalid')).toBe(false);
  });

  it('commitFailed receives the original error object', async () => {
    const element = mount(new CommitErrorProbe());
    const failure = new TypeError("Cannot read properties of undefined (reading 'save')");
    element.failure = failure;

    await element.submitNow();

    expect(element.observed).toEqual([failure]);
    expect(element.observed[0]).toBe(failure);
  });

  it('a failed commit focuses the first field it marks invalid', async () => {
    const element = mount(new CommitErrorProbe());
    element.mapFailure = () => [{ message: 'Title already used in this project', path: ['title'] }];

    await element.submitNow();

    expect(document.activeElement).toBe(element.querySelector('input[name="title"]'));
  });

  it('a failed commit with no invalid field focuses the summary', async () => {
    const element = mount(new CommitErrorProbe());

    await element.submitNow();

    expect(document.activeElement).toBe(element.querySelector('[role="alert"]'));
  });

  it('an unmapped failure keeps the generic message', async () => {
    const element = mount(new CommitErrorProbe());

    await element.submitNow();

    expect(summaryText(element)).toBe('Changes were not saved. Review the form and try again.');
    expect(element.matches(':state(loading)')).toBe(false);
  });
});

/** Two fields the user types into; `title` validates live, and an empty one is invalid. */
class LiveCommitErrorProbe extends CommitErrorProbe {
  protected override liveValidatedFields(): readonly string[] {
    return ['title'];
  }

  protected override parseDraft(draft: TitleDraft): FormSchemaResult<TitleDraft> {
    return draft.title === ''
      ? { error: { issues: [{ message: 'Enter a title.', path: ['title'] }] }, success: false }
      : super.parseDraft(draft);
  }

  protected override template(): TemplateResult {
    const edit = ({ target }: Event): void => {
      const { name, value } = target as HTMLInputElement;
      this.updateDraft({ [name]: value });
    };
    return html`${this.validationSummary()}
      <input aria-label="Title" name="title" .value=${this.draft.title} @input=${edit} />
      <input aria-label="Note" name="note" @input=${edit} />`;
  }
}
defineElement('sb-live-commit-error-probe', LiveCommitErrorProbe);

describe('FormAssociatedElement — a commit error on a live-validated field', () => {
  async function mountRefused() {
    const element = mount(new LiveCommitErrorProbe());
    element.mapFailure = () => [{ message: 'Title already used', path: ['title'] }];
    await element.submitNow();
    const input = (name: string): HTMLInputElement => element.querySelector(`[name="${name}"]`)!;
    return { element, note: input('note'), title: input('title') };
  }

  it('stays when focus leaves the field and when another field is edited', async () => {
    const { element, note, title } = await mountRefused();
    expect(document.activeElement).toBe(title);

    title.blur();
    expect(summaryText(element)).toBe('Title already used');

    await userEvent.fill(note, 'x');
    expect(summaryText(element)).toBe('Title already used');
    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect(element.validity.valid).toBe(false);
  });

  it('goes when its own field is edited, and a parse error takes its place', async () => {
    const { element, title } = await mountRefused();

    await userEvent.fill(title, '');
    expect(summaryText(element)).toBe('Enter a title.');

    await userEvent.fill(title, 'Another plan');
    expect(summaryText(element)).toBe('');
    expect(title.hasAttribute('aria-invalid')).toBe(false);
    expect(element.validity.valid).toBe(true);
  });
});
