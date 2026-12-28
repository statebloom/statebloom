---
'@statebloom/view': patch
---

`sb-radio`, `sb-toggle`, `sb-toggle-group`, `sb-select-item`, `sb-accordion` and
`sb-accordion-trigger` now have a `disabled` property that reflects the attribute, so
`.disabled=${...}` works as on a native control. The element manifest also lists the attributes that
`sb-menu`, `sb-context-menu`, `sb-tooltip` and `sb-popover` read when they connect.
