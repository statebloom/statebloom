// The `@statebloom/view/forms` subpath barrel: form primitives. It holds the stateless
// `field()`/`fieldA11y()` label↔control primitive, `fieldArray()`, `formErrorSummary()`, and the
// `FormAssociatedElement` `attachInternals()` base with draft→commit semantics and per-field
// Zod-issue surfacing, and `formControl()`, which gives any element the members of a native form
// control. The schema-driven `DeclarativeFormElement` lives in `@statebloom/ui/forms`
// because it composes `@statebloom/ui` primitives, and the package graph runs `@statebloom/ui` ->
// `@statebloom/view`, never the reverse (design_system_authoring.md §5k Rule 1).
// No i18n or application coupling: the host
// injects message text and locale-change re-rendering via `configureDefaultFormMessages` /
// `refreshMountedForms`, and validation is a plain `FormSchemaResult` discriminated union (no Zod
// dependency). Also re-exported through the root barrel; this subpath is a tree-shakeable subset of
// the root export, like `signals` / `latency-budget`.
export { field, fieldA11y, type FieldControlBinding, type FieldOptions } from './field.js';
export { fieldArray, type FieldArrayOptions } from './field-array.js';
export {
  formErrorSummary,
  type FormErrorSummaryEntry,
  type FormErrorSummaryOptions,
} from './form-error-summary.js';
export {
  FormAssociatedElement,
  formClasses,
  type FormSchemaResult,
} from './form-associated-element.js';
export {
  formControl,
  type ConfiguredControl,
  type ConstraintViolation,
  type FormControlClass,
  type FormControlElement,
  type FormSubmission,
  type NativeFormControl,
} from './form-control.js';
export { reportChange, reportChoice, reportInput } from './value-events.js';
export {
  configureDefaultFormMessages,
  formMessageSource,
  refreshMountedForms,
  type FormMessages,
  type FormSchemaIssue,
} from './form-messages.js';
