---
'@statebloom/local-first': patch
---

With several tabs, `wipe()` in a tab that does not lead now rejects when the store core failed to delete
the data (#854). It resolved before, and the leading tab received the error instead.
