// The text of a form control for a value that is missing or refused. Kept apart from
// `form-associated-element.ts`, so a control that only needs the text (a switch, a combobox) does not
// load the draft and commit code.
import { messageSource, type CatalogSource, type FormMessages } from '../messages.js';

/** The form group of the message catalog. Include it in the source of an element that is a form
 * control and has text of its own. */
export const formMessageSource: CatalogSource<FormMessages> = /* @__PURE__ */ messageSource({
  form: {
    invalid: (field, issue) => issue.message || (field === '' ? '' : `${field} is not valid.`),
    saveFailed: 'Changes were not saved. Review the form and try again.',
    validationSummary: 'Review the highlighted fields.',
  },
});
