---
'@statebloom/view': patch
---

`sb-select` types ahead like menus and listboxes: a repeated letter cycles through the matches, a
pause of 700 ms (was 500 ms) starts a new search, and an option is found by its `aria-label` or by its
text without `aria-hidden` parts. A select moved in the page forgets the typed letters, so Space
opens it again (#760).
