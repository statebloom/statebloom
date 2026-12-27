---
'@statebloom/observe': minor
'@statebloom/local-first': patch
---

`redact` takes a new option, `booleans: 'tag'`, which replaces every boolean with `'‹bool›'`; the default still keeps them. The inspection snapshot of `@statebloom/local-first` uses it for each intent's `change`, which is documented to carry field structure and no values but showed whether a flag was true or false. Subscription params keep their booleans.
