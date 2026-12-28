---
'@statebloom/ui': patch
---

Escape in the open calendar of `sb-date-picker` closes the calendar alone, also inside an `sb-popover`, which
closed with it (#966). Enter in its text field presses the form's first submit button, as in a native field: it
submitted the form past a disabled or `loading` button, and without the button's `name` and `value`.
