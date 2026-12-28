---
'@statebloom/testing': patch
---

`tabWalk` and `expectTabWalk` started on a focused element no longer report a `body` problem on a
clean page, and a `trap` names the stop focus came back to. The walk goes once round the page, so the
start element is its last stop (#900).
