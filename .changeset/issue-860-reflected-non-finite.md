---
'@statebloom/view': patch
---

A `defineView` prop with `reflect: true` and the built-in conversion keeps the value written to its
property. `Infinity` and `NaN` used to fall back to the default in production and to report an invalid
attribute in development. An attribute with such a text is still refused, and a prop with its own `parse`
or `stringify` still takes what the written text gives (#860).
