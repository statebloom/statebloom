---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** a form now shows the `message` of each `parseDraft` issue (`parse` on
`sb-declarative-form`) to the person filling it in, under its field or, for an issue with an empty
`path`, above the fields. Before, both were replaced by generic text. `FormMessages.invalid` is now
`invalid(field, issue)`: the default returns `issue.message`, or "{field} is not valid." when it is
empty, and it is also called for form-level issues, with `field` set to `''`. A form-level message
also stays while a single field is re-validated on blur (#391).
Migration: check that your schema messages are written for users, or set `invalid` in the `form` group
of `provideMessages` to translate or replace them; a provider that builds text from
`field` returns `''` for `field === ''` to keep the generic summary. Code that calls
`messages().invalid(label)` passes an issue, such as `{ message: '', path: [] }`.

**Breaking:** `FormAssociatedElement.inlineFieldError` is removed, and a form with one invalid field
now shows its message under that field too, not only above the fields; the control is described by
that message. Migration: render `fieldError(field)` where `inlineFieldError(field)` was used.
