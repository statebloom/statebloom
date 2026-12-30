---
'@statebloom/lint-preset': patch
---

The `hand-built-overlay` rule reports `role`, `aria-modal` and `popover` only inside a tag. It also
reported these words in the text of an element, such as "Open the popover" (#943).
