---
'@statebloom/view': patch
---

An arrow key pressed on a focused disabled `<sb-radio>`, `<sb-toggle>` or `<sb-accordion-trigger>` goes to the
nearest enabled one in the direction of the key. Before, it moved as if the first enabled one had focus.
