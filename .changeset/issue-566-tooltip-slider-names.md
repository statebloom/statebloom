---
'@statebloom/view': patch
'@statebloom/ui': minor
---

A development build reports (`SB405`) a `[data-tooltip-trigger]` of `sb-tooltip` that has no accessible
name, such as an icon-only button: the tooltip describes the trigger and does not name it (#566).

**Breaking:** `slider()` requires `label` or `labelledby` in its type, as `tabs()` does. Migration: pass
one of the two; a slider that a `<label>` outside it names takes `labelledby` with that label's id.
