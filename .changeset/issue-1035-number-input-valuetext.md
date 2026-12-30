---
'@statebloom/ui': patch
---

`<sb-number-input>` always writes `aria-valuetext`: the number as the field writes it, or the text
that is no number. VoiceOver no longer reads the field as a percentage of the range between `min` and
`max` (#1035).
