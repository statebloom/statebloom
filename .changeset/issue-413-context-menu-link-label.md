---
'@statebloom/view': patch
---

`sb-context-menu` no longer takes over a link trigger: a click and Enter follow the link and Space
keeps its native behavior. Right-click, long press, Shift+F10, the ContextMenu key and `show()` still
open the menu. A click or long press on a `<label>` inside a trigger now acts on the label's control
only, and a trigger containing a label no longer becomes a `role="button"` (#413).
