---
'@statebloom/view': patch
'@statebloom/ui': patch
---

VoiceOver with Safari reads the title and role of a dialog that opens on a text field with a value, and
the field's label. It often said only the last word of the value. In `sb-overlay`, `dialog()`,
`alertDialog()` and `drawer()` such a field now gets the focus two frames after the dialog opened, so a
test has to wait for it before it types. In Safari the caret is at the start of the value, as in any dialog with an
`autofocus` field; it was at the end. Every other target still gets the focus at once (#461).
