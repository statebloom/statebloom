---
'@statebloom/view': patch
---

`sb-menu`, `sb-context-menu` and `sb-menubar` close when the focus moves to something outside them, such
as a toast with F6 or a field that a script focuses, and leave the focus there. A menu item whose
handler focuses something outside the menu keeps the focus there too. Escape also closes an open menu
while nothing has the focus (#806).
