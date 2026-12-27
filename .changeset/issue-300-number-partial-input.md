---
'@statebloom/ui': patch
---

A `kind: 'number'` field of `DeclarativeFormElement` keeps partial input such as `1e` or `-` while the
user types; the form used to blank the field, so typing `1e3` left `3`. The draft holds `''` until the
text is a number, and submitting partial text now marks the field invalid instead of passing `''` to
`commit`. Reset, a restored draft and new `initialValues` still update the field (#300).
