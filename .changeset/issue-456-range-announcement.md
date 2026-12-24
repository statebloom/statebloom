---
'@statebloom/ui': patch
---

VoiceOver says "Selected range: …" when a range is chosen in the calendar of `sb-date-picker`. The
announcement comes half a second after the dialog has closed and focus is back on the trigger (#456).
