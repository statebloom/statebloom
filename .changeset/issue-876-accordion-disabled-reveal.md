---
'@statebloom/view': minor
---

A disabled `sb-accordion` follows a panel that find in page or a link to a fragment reveals: the item
opens, and its trigger says so. The browser showed the text while the trigger still said collapsed.
`AccordionContext` has a new method, `reveal(value)`, for this. Clicks and keys on the triggers of a
disabled accordion still do nothing (#876).
