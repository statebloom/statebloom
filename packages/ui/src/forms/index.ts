// The `@statebloom/ui/forms` subpath barrel: the schema-driven form composer.
//
// It lives in `@statebloom/ui`, not `@statebloom/view/forms`, because
// `guides/design_system_authoring.md` §5k Rule 1 puts a composer of `@statebloom/ui`
// primitives in `@statebloom/ui`: the package graph runs `@statebloom/ui` -> `@statebloom/view` and never
// the reverse, so a form that renders
// `InputElement`/`TextareaElement` cannot sit below them. `FormAssociatedElement`, `field()`,
// `fieldArray()`, `formErrorSummary()` and the message/locale seams stay in `@statebloom/view/forms`
// — they are infrastructure with no primitive of their own, and this module re-exports none of them.
// Import both subpaths when you need both; they are separate layers on purpose.
export {
  DECLARATIVE_FORM_DEFAULT_TAG,
  declarativeForm,
  declarativeFormDeclaration,
  DeclarativeFormElement,
  defineDeclarativeForm,
  type DeclarativeField,
  type DeclarativeFormDraftChangeDetail,
  type DeclarativeFormLoadingChangeDetail,
} from './declarative-form-element.js';
