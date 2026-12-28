---
'@statebloom/testing': patch
---

`renderSnapshot()` gives each id in an `aria-controls` list a token of its own, so a wrong id in the
list shows, and it rewrites the ids in `popovertarget` and `commandfor` to tokens too. A snapshot that
holds a literal id in one of these, or one token for several ids in `aria-controls`, changes (#945).
