---
'@statebloom/ui': patch
---

`<sb-date-picker>` remembers that its `autocomplete` once named a secret, such as `one-time-code`. Removing the
token no longer hands the date to the browser to store for Back, and a stored date is still refused.
`<sb-input>` and `<sb-textarea>` already work this way.
