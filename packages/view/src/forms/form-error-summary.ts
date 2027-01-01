// Form-level error summary primitive. A stateless lit-html template function (§3, the same shape as
// field.ts) that renders every currently-invalid field as one navigable list: the second error channel
// next to field()'s per-field inline error. The base `FormAssociatedElement`
// (form-associated-element.ts) surfaces every Zod issue, not just the first: `applyValidationIssues`
// maps every issue and `fieldError(field)`/`fieldErrorEntries()` return each of them. Without this
// primitive a form can show them only through the single-message `validationSummary()` (generic
// "Review the highlighted fields." once 2+ fields are invalid) or per-field styling.
// `formErrorSummary()` gives a screen-reader or keyboard user one place that lists every invalid
// field, each entry navigable straight to it.
//
// Three accessibility mechanisms this primitive relies on:
//   - `role="alert"` on the container: the whole list is announced as one live-region update when it
//     first appears (mirroring `validationSummary()`'s own `role="alert"`), rather than silently
//     reflowing content a screen-reader user has to go looking for.
//   - `tabindex="-1"` on the container: not in the natural tab order, but a valid `.focus()` target — a
//     form's submit handler can call `summaryEl.focus()` after a failed submit so keyboard/AT focus
//     lands on the summary immediately. This is the same "focus moves to the thing that needs
//     attention" contract `internals.reportValidity()`'s native anchor argument gives a single field,
//     generalized here to every invalid field at once.
//   - Each entry is an `<a href="#fieldId">` whose click (Enter gives one too) moves focus to the element
//     carrying that `id`, the same `id` `field()` (field.ts) assigns the control it wraps. The link never
//     navigates, also when there is no such element: under a `<base href>`, or with routes in the hash,
//     that would leave the page and lose the draft. The caller wires nothing.
//
// No application coupling: imports only `lit-html` and reuses
// the sibling `formClasses.error` token string for error styling, so no new colors are defined here.
// Every entry's `label` and `message` is caller-supplied; the one built-in text, the `title` of the
// message catalog, is neutral, non-urgent, non-blaming phrasing, matching the
// taxonomy's non-coercive-language guidance (the project taxonomy), rather than
// "Fix these errors" / "You must…".
import { html, nothing, type TemplateResult } from 'lit-html';
import { ifDefined } from 'lit-html/directives/if-defined.js';
import { cx } from '../cx.js';
import { type FormErrorSummaryMessages, messageSource, type MessageSource } from '../messages.js';
import { focusFragment } from '../transient-focus.js';
import { formClasses } from './form-classes.js';

/** One invalid field's entry in a {@link formErrorSummary} list: its target `id`, label, and message. */
export interface FormErrorSummaryEntry {
  /** The invalid control's `id` — the `#fieldId` anchor target. Must match the `id` `field()` assigned
   * the control (field.ts's `FieldOptions.id`), or the entry has nothing to focus. */
  readonly fieldId: string; // parse-once-exempt: DOM element id (HTML `id`/`#fragment` target), not an application domain identifier — branded ID types don't apply.
  /** The field's accessible label — normally the same string passed as `field()`'s own `label` option. */
  readonly label: string;
  /** The field's resolved error message, e.g. from `fieldError(field)` / `fieldErrorEntries()`. */
  readonly message: string;
}

/** Options accepted by {@link formErrorSummary}. */
export interface FormErrorSummaryOptions {
  /** Escape-hatch extra classes on the container, appended after the primitive's own (§9). */
  readonly class?: string | undefined;
  /** Every currently-invalid field to list. Rendering `nothing` when this is empty is what lets a
   * caller unconditionally include `formErrorSummary({ errors: this.fieldErrorEntries()... })` in a
   * template without a separate presence check. */
  readonly errors: ReadonlyArray<FormErrorSummaryEntry>;
  /** Neutral heading above the list. Default: the `title` message, "Please review the following". */
  readonly heading?: string | undefined;
  /** The container's `id` — lets a form's submit handler `querySelector` + `.focus()` it directly. */
  readonly id?: string | undefined;
}

const formErrorSummaryText: MessageSource<FormErrorSummaryMessages> = /* @__PURE__ */ messageSource(
  {
    formErrorSummary: { title: 'Please review the following' },
  }
);

/**
 * The form-level error summary primitive: renders `nothing` when `errors` is empty, otherwise a
 * `role="alert"` list of every currently-invalid field, each entry a focus-to-field link.
 *
 * ```ts
 * formErrorSummary({
 *   id: 'task-form-errors',
 *   errors: this.fieldErrorEntries().map(({ field, message }) => ({
 *     fieldId: field,
 *     label: this.fieldLabel(field),
 *     message,
 *   })),
 * });
 * ```
 */
export function formErrorSummary(
  options: FormErrorSummaryOptions
): TemplateResult | typeof nothing {
  const { class: extra, errors, heading, id } = options;
  if (errors.length === 0) {
    return nothing;
  }
  return html`
    <div
      class=${cx(formClasses.error, 'sb:space-y-2', extra)}
      id=${ifDefined(id)}
      role="alert"
      tabindex="-1"
    >
      <p class="sb:font-medium">${heading ?? formErrorSummaryText.read().title}</p>
      <ul class="sb:list-disc sb:space-y-1 sb:ps-5 sb:last:my-0">
        ${errors.map(
          (entry) => html`
            <li>
              <a
                class="sb:underline sb:underline-offset-2 sb:hover:no-underline sb:active:no-underline"
                href=${`#${entry.fieldId}`}
                @click=${(event: Event) => {
                  event.preventDefault();
                  focusFragment(entry.fieldId);
                }}
              >
                ${entry.label}: ${entry.message}
              </a>
            </li>
          `
        )}
      </ul>
    </div>
  `;
}
