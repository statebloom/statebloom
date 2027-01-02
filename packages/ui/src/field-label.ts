// Shared label and error markup for the form primitives (`input.ts`, `textarea.ts`, `otp-input.ts`,
// `checkbox.ts`, `switch.ts`, `forms/declarative-form.ts`). A control with `required` set tells assistive tech through the native
// attribute or `aria-required`, but sighted users get no cue until a failed submit (WCAG 3.3.2), so
// the label carries a visible asterisk. It is the marker `field()` in `@statebloom/view/forms`
// renders: an `aria-hidden` ` *` inside the label, so a screen reader hears "required" once, from
// the control, not "star" as well. One template here keeps the primitives from drifting apart.
import type { OutsideLabel } from '@statebloom/view/element';
import {
  html,
  ifDefined,
  nothing,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view';

/**
 * For the tag of an element that styles a control the author wrote: the author's `<label for>` beside
 * it looks like one that wraps it. No specificity, so that a class of the author's wins.
 */
export const separateLabelClass =
  'sb:[:where(&>label)]:text-sm sb:[:where(&>label)]:font-semibold sb:[:where(&>label)]:text-app-fg';

/**
 * {@link separateLabelClass} for the tag of a field that takes notes. A `<p>` of the author's inside it,
 * the hint or the error a server wrote, looks like ours and has a line of its own. While the tag is
 * `invalid` the last one is the error. No specificity to speak of, so that a class of the author's wins.
 */
export const authoredFieldClass = `${separateLabelClass} sb:[:where(&>p)]:my-1 sb:[:where(&>p)]:basis-full sb:[:where(&>p)]:text-xs sb:[:where(&>p)]:text-text-muted sb:[:where(&[invalid])>p:where(:last-of-type)]:text-danger-soft-text`;

/** The visible required marker: an `aria-hidden` ` *`, or nothing when the control is not required. */
export function requiredMarker(required: boolean | undefined): TemplateResult | typeof nothing {
  return required === true
    ? html`<span aria-hidden="true" data-required-marker> *</span>`
    : nothing;
}

/** {@link requiredMarker} for the name of a group, which has no required state for assistive technology to
 * read: `word`, hidden from view, ends the name. The space is outside of it, or the words could run together. */
export function groupRequiredMarker(
  required: boolean | undefined,
  word: string
): TemplateResult | typeof nothing {
  return required === true
    ? html`${requiredMarker(true)} <span class=${visuallyHiddenClass()}>${word}</span>`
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

/** The naming options of a field. */
export interface FieldNaming {
  readonly hideLabel?: boolean;
  readonly label: string | undefined;
  readonly labelledby: string | undefined;
  readonly required: boolean;
}

/** How a rendered native control gets its name: the `<label>` of the element, or attributes. */
export interface OwnFieldLabel {
  readonly ariaLabel: string | undefined;
  readonly ariaLabelledby: string | undefined;
  readonly label: TemplateResult | typeof nothing;
}

/** The label of the native control `id`, or else the attributes that take its name from the page. */
export function ownFieldLabel(
  id: string,
  { hideLabel = false, label, labelledby, required }: FieldNaming,
  outside: OutsideLabel | undefined
): OwnFieldLabel {
  return {
    ariaLabel: outside !== undefined && outside.ids === undefined ? outside.text : undefined,
    ariaLabelledby: labelledby ?? outside?.ids,
    label:
      label === undefined
        ? nothing
        : fieldLabel({
            // Never `hidden`, which would take it out of the accessibility tree.
            class: hideLabel ? visuallyHiddenClass() : 'sb:text-sm sb:font-semibold sb:text-app-fg',
            for: id,
            label,
            required,
          }),
  };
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
    <p
      class="sb:mt-1 sb:mb-0 sb:text-xs sb:font-medium sb:text-danger-soft-text ${extraClass}"
      role="alert"
    >
      ${message}
    </p>`;
}

/** The options that say something under a field. */
export interface FieldNoteOptions {
  readonly errorMessage: string | undefined;
  readonly hint: string | undefined;
  readonly invalid: boolean;
}

/** The hint and the error under the control `id`, and the ids its `aria-describedby` needs, the hint
 * first: it explains the rule, and the error the way it is broken. The hint stays while an error shows. */
export function fieldNotes(
  id: string,
  { errorMessage, hint, invalid }: FieldNoteOptions
): {
  readonly content: TemplateResult;
  readonly errorId: string | undefined; // parse-once-exempt: the id of a DOM element
  readonly hintId: string | undefined; // parse-once-exempt: the id of a DOM element
} {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = invalid && errorMessage ? `${id}-error` : undefined;
  return {
    content: html`${
      hintId === undefined
        ? nothing
        : html`<p class="sb:mt-1 sb:mb-0 sb:text-xs sb:text-text-muted" id=${hintId}>${hint}</p>`
    }${errorId === undefined ? nothing : fieldErrorMessage(errorId, errorMessage!)}`,
    errorId,
    hintId,
  };
}
