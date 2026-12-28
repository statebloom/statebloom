---
'@statebloom/view': minor
---

A copy of a rendered `sb-radio-group`, `sb-toggle-group`, `sb-accordion` or other element, made with
`cloneNode(true)` or from its `innerHTML`, reports its own `aria-checked`, `aria-expanded`,
`aria-disabled` and other ARIA state. It kept the values of the original. An element now lists the ARIA
values it wrote in a `data-aria-defaults` attribute, which shows in a markup snapshot; do not write it
yourself. A `role` or `aria-*` attribute of yours still wins, on a copy too (#875).
