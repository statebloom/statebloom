---
'@statebloom/ui': patch
---

`pagination()` no longer drops keyboard focus. Previous and Next on the first or last page now carry
`aria-disabled="true"` instead of the native `disabled` attribute, so they stay focusable and a click
does nothing; a test that selected `button:disabled` should select `[aria-disabled="true"]`, and a
style `[data-disabled]`.
The page buttons are keyed by page number, so after choosing a page the range can shift without moving
focus to a neighbouring number. (#117)
