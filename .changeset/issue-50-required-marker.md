---
'@statebloom/ui': minor
'@statebloom/view': minor
---

`sb-input`, `sb-textarea`, `sb-otp-input`, `sb-checkbox` and `sb-switch` show a visible required marker.
With `required: true` the label gets an `aria-hidden` ` *` after its text, the same marker `field()`
renders, so sighted users see which fields are required before a failed submit. The attribute on the
text controls is unchanged, so screen readers still announce "required" once.

`sb-checkbox` and `sb-switch` gain `required`, `invalid` and `errorMessage`. `required` sets
`aria-required` and makes the host report `valueMissing` while the control is off, so
`form.checkValidity()` is false and a native submit is blocked and focuses the control. `invalid` and
`errorMessage` work as on `sb-input`: `aria-invalid`, a `role="alert"` message named by
`aria-describedby`, and `data-invalid` on the host.

`FormAssociatedElement` gains a protected `constraintViolation(draft)` hook and the exported
`ConstraintViolation` type, for a control whose rendered element has no native `required`. (#50)
