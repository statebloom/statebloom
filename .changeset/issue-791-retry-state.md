---
'@statebloom/store': patch
---

The write-path coordinator keeps what it remembers of the writes it retries in one place, in place of four that were cleared by hand (#791). Nothing changes for an application.
