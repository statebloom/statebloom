---
'@statebloom/view': minor
---

`ComboboxOption` takes `disabled`. A disabled `sb-combobox` option carries `aria-disabled="true"` and
`data-disabled`, the arrow keys still highlight it, and nothing selects it: Enter and a click leave
the list open, and Tab and Alt + Arrow Up close it, without a `change` (#366).
