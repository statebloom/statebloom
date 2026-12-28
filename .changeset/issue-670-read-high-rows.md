---
'@statebloom/view': patch
---

Page Down and Page Up read on through a list or table row that is higher than the grid (#670). They scroll to its
end or its start before the cursor moves to another row, so a keyboard user can read all of it. In a grid whose
header scrolls away, Page Up on the first row goes on to the header. Rows that fit, the arrow keys and Shift with
Page Down or Page Up work as before.
