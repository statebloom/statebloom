// The `@statebloom/view/forms` entry point: form primitives. It holds the stateless
// `field()`/`fieldA11y()` label↔control primitive, `fieldArray()`, `formErrorSummary()`, and the
// `FormAssociatedElement` `attachInternals()` base with draft→commit semantics and per-field
// Zod-issue surfacing, `formControl()`, which gives any element the members of a native form
// control, and `formValue()`, which makes a `defineView` element one. The schema-driven `DeclarativeFormElement` lives in `@statebloom/ui/forms`
// because it composes `@statebloom/ui` primitives, and the package graph runs `@statebloom/ui` ->
// `@statebloom/view`, never the reverse (design-system-authoring.md §5k Rule 1).
// No i18n or application coupling: message text comes from the message catalog
// (`@statebloom/view/messages`), and validation is a plain `FormSchemaResult` discriminated union (no Zod
// dependency). None of it is on the root entry.
export { field, fieldA11y, type FieldControlBinding, type FieldOptions } from './field.js';
export { fieldArray, type FieldArrayOptions } from './field-array.js';
export {
  formErrorSummary,
  type FormErrorSummaryEntry,
  type FormErrorSummaryOptions,
} from './form-error-summary.js';
export { FormAssociatedElement, type FormSchemaResult } from './form-associated-element.js';
export { formClasses } from './form-classes.js';
export {
  formControl,
  type ConstraintViolation,
  type FormControlClass,
  type FormControlElement,
  type FormSubmission,
  type NativeFormControl,
} from './form-control.js';
export { formValue } from './form-value.js';
export type {
  FieldViolation,
  FormAssociation,
  FormField,
  FormValueOptions,
  FormViewHost,
  FormViewMembers,
  ValueConversion,
} from './form-value-types.js';
export { reportChange, reportChoice, reportInput } from './value-events.js';
export { formMessageSource } from './form-text.js';
// Also on `/messages`, which has the texts of every element: a `FormSchemaResult` is made of these issues,
// and the element's `messages` property takes these texts.
export type { FormMessages, FormSchemaIssue } from '../messages.js';
