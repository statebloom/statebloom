---
'@statebloom/ui': minor
---

While the user is in an `<sb-number-input>`, it shows the number without group separators: `1,234.5` becomes
`1234.5`, and is formatted again when the field is left. Before, deleting one digit left a separator in the wrong
place, and the field refused the text. This also applies to the `number` fields of `sb-declarative-form`. A test
that reads the text of a focused field sees it without separators. `value`, the events and what the form submits
are the same.
