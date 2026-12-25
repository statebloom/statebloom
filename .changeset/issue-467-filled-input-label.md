---
'@statebloom/ui': patch
---

VoiceOver with Safari reads the label, hint and error of a filled `sb-input` reached with Tab. For a
field that Safari can fill by itself, such as a name, it often said only "Maya selected", because Safari
rebuilt the field for its AutoFill button and selected the value a second time. `sb-input` now has that
part built as soon as the field has a value (#467).
