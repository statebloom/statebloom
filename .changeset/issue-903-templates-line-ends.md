---
'@statebloom/template-check': patch
---

`statebloom-template-check` no longer drops the findings below a U+2028, a U+2029 or a lone carriage
return in a file. It ends lines where `tsc` does, also in the line number it prints and for
`statebloom-template-check-ignore` (#903).
