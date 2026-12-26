---
'@statebloom/view': patch
---

`sb-select` now keeps `multiple`, `value` and `values` written before it is connected or defined.
A `multiple` property set without the attribute used to be lost on connection, which submitted only
the first value, and properties set before definition were ignored. Adding or removing the
`multiple` attribute also updates `aria-multiselectable` on the listbox (#523).
