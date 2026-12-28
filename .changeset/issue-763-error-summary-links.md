---
'@statebloom/view': patch
---

An entry of `formErrorSummary()` moves focus to its field and never navigates (#763). In a page with a
`<base href>` it loaded another page, and with routes in the hash it changed the route, so the unsaved draft
was lost.
