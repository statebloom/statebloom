---
'@statebloom/ui': patch
---

In forced-colors mode (Windows high contrast) a `primary` button from `button()`, `buttonClass()` or `<sb-button>` now has a border, so it no longer looks like plain text, and the current page of `pagination()` and `<sb-pagination>` has a thicker border in the highlight colour. Both borders are drawn over the button on its `::before`, so the size does not change and `class` overrides of padding and border still apply (#484).
