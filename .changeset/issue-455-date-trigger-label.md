---
'@statebloom/ui': patch
---

VoiceOver says the label of `sb-date-picker` together with the chosen date. The `<label>` of a picker
without a text field now has a `for` that points at the trigger. Clicking it still moves focus to the
trigger without opening the calendar (#455).
