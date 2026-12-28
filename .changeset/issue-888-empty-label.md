---
'@statebloom/ui': patch
---

An empty `label` of `badge()`, `<sb-badge>`, `sparkline()` and `<sb-sparkline>` counts as none. It gave an image
without a name, and a badge hid its text from screen readers. The placeholder of a sparkline without a label is
now `aria-hidden` too (#888).
