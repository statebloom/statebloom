---
'@statebloom/ui': patch
---

In forced-colors mode (Windows high contrast) a `primary` button from `button()`, `buttonClass()` or `<sb-button>` now has a border, so it no longer looks like plain text, and the current page of `pagination()` and `<sb-pagination>` has a thicker border in the highlight colour. Both take the border's width out of the padding, so the size does not change. A padding override passed as `class` does not apply to a `primary` button in forced-colors mode; repeat it with the `forced-colors:` variant to keep it there (#484).
