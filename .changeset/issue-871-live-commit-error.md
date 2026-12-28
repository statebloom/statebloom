---
'@statebloom/view': patch
'@statebloom/ui': patch
---

An error that a failed save puts on a live-validated field, such as "Email already registered", stays until
that field is edited or the form is submitted again (#871). It disappeared when focus left the field or
another field was edited. This covers every `type: 'email'` field of `<sb-declarative-form>`.
