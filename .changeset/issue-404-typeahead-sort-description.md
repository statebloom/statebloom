---
'@statebloom/view': minor
---

A `RovingTabindexController` listbox now has type-ahead: typing moves to the next item whose label (its `aria-label`, else its text) starts with what was typed, a repeated character cycles through the matches, and Space is part of the search while one is running. Toolbars and the other roles are unchanged. If your listbox has its own single-character shortcuts, call `preventDefault()` in a handler on the item, and the controller leaves the key alone.

The sortable headers of `createTable` now have the accessible description "Activate to sort", so a screen reader says they can be activated. The `sort` message translates it.
