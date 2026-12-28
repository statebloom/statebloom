---
'@statebloom/view': patch
---

`sb-accordion-panel` keeps the `padding` and the `display` of its `style` attribute. The first render
removed them, and a panel with `style="display: grid"` showed as a block. They step aside only while
the panel is collapsed (#761).
