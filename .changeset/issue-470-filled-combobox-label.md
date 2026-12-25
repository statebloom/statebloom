---
'@statebloom/view': patch
---

VoiceOver with Safari reads the label of a filled `sb-combobox`, whether Tab, a script or a click on the
label gives it the focus. It often said only the value, such as "Berlin selected" or "Berlin". The caret
is still after the value, and Tab still selects it. Only a caret that a script set in the inner input
before its first focus can move to the end of the value (#470).
