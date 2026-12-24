// Shared label and error markup for the form primitives (`input.ts`, `textarea.ts`, `input-otp.ts`,
// `checkbox.ts`, `switch.ts`, `forms/declarative-form-element.ts`). A control with `required` set tells assistive tech through the native
// attribute or `aria-required`, but sighted users get no cue until a failed submit (WCAG 3.3.2), so
// the label carries a visible asterisk. It is the marker `field()` in `@statebloom/view/forms`
// renders: an `aria-hidden` ` *` inside the label, so a screen reader hears "required" once, from
// the control, not "star" as well. One template here keeps the primitives from drifting apart.
import { html, ifDefined, nothing, type TemplateResult } from '@statebloom/view/view';

/** The visible required marker: an `aria-hidden` ` *`, or nothing when the control is not required. */
export function requiredMarker(required: boolean | undefined): TemplateResult | typeof nothing {
  return required === true
    ? html`<span aria-hidden="true" data-required-marker> *</span>`
    : nothing;
}

/** What {@link fieldLabel} renders. */
export interface FieldLabelOptions {
  /** The label's classes, including `visuallyHiddenClass()` when the label is hidden. */
  readonly class: string;
  /** The `id` of the control the label names. */
  readonly for: string;
  /** The label's own `id`, for a control that names itself through `aria-labelledby`. */
  readonly id?: string;
  readonly label: string;
  /** Appends the visible required marker. */
  readonly required: boolean | undefined;
}

/** A `<label for>` with the visible required marker after the text when `required` is set. */
export function fieldLabel(options: FieldLabelOptions): TemplateResult {
  return html`<label class=${options.class} for=${options.for} id=${ifDefined(options.id)}
    >${options.label}${requiredMarker(options.required)}</label
  >`;
}

/**
 * The text a control's `aria-describedby` points at while its error is shown: a hidden copy, beside the
 * visible `role="alert"` that announces the error when it appears. VoiceOver leaves out a description
 * that is an alert or holds one, so it said "invalid data" and never why (#454). Rendered before the
 * alert, which stays the last child for spacing utilities.
 */
export function errorDescription(id: string, message: string): TemplateResult {
  return html`<span hidden id=${id}>${message}</span>`;
}

/** The consumer-owned error message under a control, announced when it appears. `id` is what the
 * control's `aria-describedby` points at. */
export function fieldErrorMessage(id: string, message: string, extraClass = ''): TemplateResult {
  return html`${errorDescription(id, message)}
    <p class="mt-1 text-xs font-medium text-destructive-soft-text ${extraClass}" role="alert">
      ${message}
    </p>`;
}
