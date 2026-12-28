---
'@statebloom/ui': patch
---

A `spinner()`, `emptyState({ announce: true })` or `<sb-callout announce>` that is hidden and shown again is
announced each time it is shown, and so are `<sb-spinner>` and `<sb-empty-state announce>` when `hidden` leaves
their tag. Only the first time was spoken (#885).
