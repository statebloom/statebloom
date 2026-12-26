---
'@statebloom/ui': patch
---

`sb-checkbox-group` and `checkboxGroup()` take the choices the browser restores (Back, a reopened
tab). They kept the old ones, so the next `onChange` or `items-change` left out what was restored, and
a host that saved from it lost those choices. A restore calls neither, and does not change what
`form.reset()` returns to.

`sb-checkbox` now stores an unchecked box and the choice of a disabled one as form state. Going Back in
Chromium brought back a box that starts checked as checked after the user had cleared it (#619).
