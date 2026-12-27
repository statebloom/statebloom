---
'@statebloom/view': patch
'@statebloom/ui': patch
---

`<label for>` now works with `<sb-select>` and `<sb-radio-group>`. The label names the control, and a click on it focuses the select's trigger or the radio that holds the tab stop. It selects nothing. An `aria-label` or `aria-labelledby` you set on the trigger, the list or the group still wins.

A `<label>` around an element now gives it the label's text as its name, without the element's own text.

`SelectContext` has a new member, `outsideLabel`. A custom part that reads the context needs no change.
