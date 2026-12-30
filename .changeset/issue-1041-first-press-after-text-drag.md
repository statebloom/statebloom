---
'@statebloom/view': patch
'@statebloom/ui': patch
'create-statebloom': patch
---

The first press after selected text was dragged works in Safari, which sends no `pointerdown` for it (#1041). It moves the slider and the splitter, and closes an open menu, context menu, menubar or date picker when it is outside, and a dialog when it is on the backdrop. A step button of `<sb-number-input>` focuses the field again, and the first click on a button below a field or in a form is no longer lost to an error message that moved the button. An error is also no longer held back until the next click when text was dragged out of the field or the form.
