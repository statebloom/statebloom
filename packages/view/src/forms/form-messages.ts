// The text a form control shows or hands to the browser for a value that is missing or refused, and the
// one place an application replaces it. Kept apart from `form-associated-element.ts`, so a control that
// only needs the text (a slider, a select) does not load the draft and commit code.
import type { MessageSource } from '../element-declaration.js';

/** One validation failure, in the shape `FormAssociatedElement.parseDraft` returns issues in (a Zod
 * issue's `message`/`path` fields — this file depends only on that shape, never on Zod itself).
 * The person filling in the form reads `message` (by default, see {@link FormMessages.invalid}), so
 * write it for them: what is wrong and how to fix it. An empty `message` gets the generic text. */
export interface FormSchemaIssue {
  readonly message: string;
  readonly path: readonly PropertyKey[];
}

/**
 * The three human-readable strings the form controls need but must not source from any
 * particular i18n library. `saveFailed`/`validationSummary` are resolved strings; `invalid` is a
 * function of the (already-resolved) field label and the issue, so the interpolation and any
 * translation of the issue stay with the message author. An application's provider (see {@link configureDefaultFormMessages}) is invoked
 * fresh each time the messages are read, so it always reflects the current locale.
 */
export interface FormMessages {
  /**
   * The text shown for a `parseDraft` issue, from the field's label (`fieldLabel`) and the issue.
   * The default returns `issue.message`, or "{field} is not valid." when that is empty; replace it
   * to translate or reword. For a form-level issue (empty `path`) `field` is `''`, and returning
   * `''` shows `validationSummary`. A commit-failure issue without a `message`, and a `required`
   * control without a value, arrive with an empty `message`.
   */
  invalid: (field: string, issue: FormSchemaIssue) => string;
  /** Shown when a commit throws (the submit-failure catch). */
  saveFailed: string;
  /** Generic summary when 2+ fields are invalid, or a form-level issue has no text. */
  validationSummary: string;
}

// The zero-config default: plain English, so a consumer that never configures a provider gets
// working text.
const ENGLISH_FORM_MESSAGES: FormMessages = {
  invalid: (field, issue) => issue.message || (field === '' ? '' : `${field} is not valid.`),
  saveFailed: 'Changes were not saved. Review the form and try again.',
  validationSummary: 'Review the highlighted fields.',
};

// Module-level source of truth for the messages the defaults resolve to (mirrors
// `define-element.ts`'s `currentTagPrefix`). `undefined` ⇒ the built-in English above.
let defaultFormMessagesProvider: (() => FormMessages) | undefined;

/**
 * Bootstrap-time override of the {@link FormMessages} the base `messages()` default resolves to. The
 * application calls this once, early (routing it through its i18n). Pass `undefined` to clear it (e.g.
 * a test restoring the built-in English default). Process-/module-wide, like `configureTagPrefix`:
 * all forms sharing one loaded copy of this module share one provider, which is what a
 * single-locale-per-page app wants.
 */
export function configureDefaultFormMessages(provider: (() => FormMessages) | undefined): void {
  defaultFormMessagesProvider = provider;
}

// Every connected form's re-render callback (added on connect, removed on disconnect). Storing the
// bound closure, not the instance, keeps `requestRender` out of the public API while letting the
// module-level `refreshMountedForms` fan a re-render across all live forms.
const mountedFormRenderers = new Set<() => void>();

/**
 * The form messages as the `messages` of an element declaration: what
 * {@link configureDefaultFormMessages} provides, read again when {@link refreshMountedForms} says so.
 */
export const formMessageSource: MessageSource<FormMessages> = {
  read: () => defaultFormMessagesProvider?.() ?? ENGLISH_FORM_MESSAGES,
  subscribe(listener) {
    // A closure of its own, so that two elements sharing a listener both stay subscribed.
    const refresh = (): void => listener();
    mountedFormRenderers.add(refresh);
    return () => void mountedFormRenderers.delete(refresh);
  },
};

/**
 * Re-render every currently-mounted `FormAssociatedElement` and every element whose text comes
 * from {@link formMessageSource}. The application wires this to its own
 * locale-change signal (for example `i18n.on('languageChanged', refreshMountedForms)`) so a language
 * switch re-runs each mounted form's template, with no i18n dependency in this package. A form not
 * currently connected is not in the registry and is untouched.
 */
export function refreshMountedForms(): void {
  for (const rerender of mountedFormRenderers) {
    rerender();
  }
}
