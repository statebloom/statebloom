---
'@statebloom/ui': minor
---

`readonly` on `<sb-declarative-form>` now locks the fields. Before, it only set `:state(readonly)`.
The user can no longer change a field with the keyboard, a pointer or touch, and the values are still
submitted. Text and number fields are natively `readonly`. Checkboxes and selects carry
`aria-readonly="true"` and undo a click or a choice. A read-only form does not validate on blur, and it
does not refuse a required `select` without a choice or a half-typed number. `parse` still runs on
submit, and Submit and Cancel work as before. Setting the `readOnly` property now also sets the
`readonly` attribute, so a surrounding `<form>` leaves the element out of validation.
