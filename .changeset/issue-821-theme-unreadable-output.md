---
'@statebloom/ui': patch
---

`statebloom-theme` exits with 2 and one message when the default `theme.css` cannot be read, for example because it
is a directory. It printed a stack trace and exited with 1 (#821).
