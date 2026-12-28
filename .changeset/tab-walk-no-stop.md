---
'@statebloom/testing': patch
---

`tabWalk()` on a page with no Tab stop ends after two presses, with no stops and no problems, and
`expectTabWalk()` resolves. It pressed Tab `maxStops` times and reported a `limit` problem (#944).
