---
'@statebloom/ui': patch
---

`date-picker` reported a change before its form value, restore state and validity were updated, so
saving or submitting the form at that moment could send the previous date or range, or one that had
just been cleared, and a submit could be blocked by an error the edit had already resolved. The form
is now current when `change` fires. A `value` written in the listener now also replaces the
typed text, and the range announcement names the range the picker holds (#520).
