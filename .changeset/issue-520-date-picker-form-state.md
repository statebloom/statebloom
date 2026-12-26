---
'@statebloom/ui': patch
---

`date-picker` called `onChange` before its form value, restore state and validity were updated, so
saving or submitting the form from the callback could send the previous date or range, or one that had
just been cleared, and a submit could be blocked by an error the edit had already resolved. The form
is now current when `onChange` runs. A `configuration` set from the callback now also replaces the
typed text, and the range announcement names the range the picker holds (#520).
