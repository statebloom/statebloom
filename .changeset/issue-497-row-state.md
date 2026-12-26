---
'@statebloom/view': minor
---

`sb-command` result buttons carry `data-highlighted` while highlighted and `data-disabled` when
disabled, and `RovingTabindexController` puts `data-highlighted` on its active item, so both can be
styled with an attribute selector (#497).
