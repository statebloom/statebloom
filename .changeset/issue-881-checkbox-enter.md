---
'@statebloom/ui': patch
---

Enter on `<sb-checkbox>` and on a box of `<sb-checkbox-group>` presses the form's first submit button, as on a
native checkbox (#881). It submitted the form past that button, so also while the button was disabled or
`loading`, and without its `name` and `value`. `event.submitter` is now the button.
