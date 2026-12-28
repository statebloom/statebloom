---
'@statebloom/ui': patch
---

`<sb-tabs>` and `tabs()` work with a tab whose `value` is the empty string, such as "All" beside filters, and
without a `value`. Selecting that tab removed the whole strip. `value` is no longer required: without one no tab
is selected, and Tab goes to the first enabled tab (#887).
