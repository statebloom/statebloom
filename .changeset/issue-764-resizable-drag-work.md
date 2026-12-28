---
'@statebloom/view': patch
---

Dragging the separator of `sb-resizable` does less work: it reads the computed style once per drag, not
three times per pointer move, and a move writes only the pane size and the separator's value (#764).
