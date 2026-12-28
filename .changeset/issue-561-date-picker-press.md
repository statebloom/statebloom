---
'@statebloom/ui': patch
---

`sb-date-picker` with `text-entry` no longer swallows a click on a button below it. Leaving the field with a text it
refuses showed the message at once, which moved the button before the mouse was let go. After a press the message
now appears when the press has ended. The validity of the field changes at once, as before.
