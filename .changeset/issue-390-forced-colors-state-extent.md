---
'@statebloom/ui': patch
'@statebloom/view': patch
'@statebloom/devtools': patch
---

Under forced colors, the `sb-slider` track and filled range, the indeterminate `sb-checkbox` dash
and the active row of `sb-command` stay visible, as do the time-travel panel's slider track and
thumb. The devtools panels draw their borders again (they named a token that does not exist), and the
time-travel slider no longer shows a pointer cursor, since it takes keys only (#390).
