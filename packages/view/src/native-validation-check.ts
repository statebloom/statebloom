// Development check: a `FormAssociatedElement` whose own `<form>` has no `novalidate` (SB412). The element
// copies each error onto its control with `setCustomValidity()`, and the browser refuses to submit a form
// with such a control, so the user could not submit again after fixing the error in another field.
//
// Dev-only and absent from production: the export is assigned in a bare `process.env.NODE_ENV` branch
// (`name-check.prod-bundle.node.test.ts`). Nothing here is exported from a package entry point.
import { FORM_WITHOUT_NOVALIDATE } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

const reported = new WeakSet<HTMLFormElement>();

/** Warns once per form when the one `control` is in, inside `host`, is validated by the browser. */
function checkNoValidate(host: HTMLElement, control: HTMLElement): void {
  const form = control.closest('form');
  if (form === null || form.noValidate || !host.contains(form) || reported.has(form)) return;
  reported.add(form);
  emitDiagnostic({
    code: FORM_WITHOUT_NOVALIDATE.code,
    message:
      `The <form> of <${host.localName}> has no novalidate, so the browser stops the next submit ` +
      `while an error shows. Fix: write <form novalidate> in the template. ` +
      `See: ${FORM_WITHOUT_NOVALIDATE.url}.`,
    nodeName: host.localName,
    severity: 'warn',
  });
}

// Only the bare `process.env.NODE_ENV` read folds in a production bundle. A page with no `process` (an
// import map) gets the check.
let check: typeof checkNoValidate | undefined;
try {
  if (process.env.NODE_ENV !== 'production') check = checkNoValidate;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  check = checkNoValidate;
}

/** Ask for the check of a control that shows an error; `undefined` in a production build. */
export const noValidateCheck = check;
