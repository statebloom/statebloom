---
'@statebloom/ui': minor
---

`input`, `textarea`, the typed field(s) of `date-picker` and the `input`, `number`, `select` and
`textarea` fields of `DeclarativeFormElement` take any WHATWG `autocomplete` value, typed as
`AutocompleteToken`: address lines, `country`, `bday`, `cc-*`, `tel-national`, `section-*`,
`shipping`/`billing` and `webauthn` forms included. `date-picker` still defaults to `off`. A value
that names a password, one-time code, card number or card security code keeps the field out of the
browser's restorable form state (#393).

**Breaking:** the `InputAutocomplete` type is renamed to `AutocompleteToken`. Change the import.
