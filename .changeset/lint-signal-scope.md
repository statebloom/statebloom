---
'@statebloom/lint-preset': patch
---

The `bare-signal-read` and `signal-polling` rules no longer report a plain value that shares its name
with a signal declared elsewhere in the file. Only a signal declared in a scope that encloses the
read counts (#901).
