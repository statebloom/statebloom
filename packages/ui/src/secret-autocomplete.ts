// The autofill tokens that mark a field's value as a secret (a password, a one-time code, a payment
// card number or its security code). A form control carrying one never offers its value to the
// browser as restorable form state and ignores a restored one, the same exclusion browsers apply to
// a native `<input type="password">`. Shared by `input.ts`, `textarea.ts`, `date-picker.ts` and
// `forms/declarative-form.ts`; not part of the package's public exports.

// A token anywhere in the list, so `section-*`, `shipping`/`billing` and `webauthn` forms count.
const SECRET_TOKEN =
  /(?:^|\s)(?:cc-csc|cc-number|current-password|new-password|one-time-code)(?:\s|$)/i;

/** Whether `autocomplete` names a password, one-time code, card number or card security code. */
export function isSecretAutocomplete(autocomplete: string | undefined): boolean {
  return autocomplete !== undefined && SECRET_TOKEN.test(autocomplete);
}
