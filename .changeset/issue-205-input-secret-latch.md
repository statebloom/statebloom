---
'@statebloom/ui': patch
---

`InputElement` (`sb-input`) latches a secret: once the field was a password or
one-time code, it never offers restorable form state or accepts a restore again. A password field
without a credential `autocomplete` no longer becomes restorable when a show/hide toggle switches it
to `type: 'text'` (#205).
