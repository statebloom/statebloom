---
'@statebloom/ui': patch
---

`<sb-file-input>` around your own `<input type="file">` is read with its name by VoiceOver in Safari, also when the input is inside its `<label>`. The element adds `aria-labelledby` to such an input, and an `id` to a label that has none. An input with its own `aria-label`, `aria-labelledby` or a second label keeps the name it has (#1034).

Playwright computes the name of such an input as "Logo Choose File". A test that asks for a role with the exact name "Logo" finds it with `getByLabel('Logo', { exact: true })` instead.
