---
'@statebloom/view': patch
---

The command palette's query input now sets `aria-haspopup="grid"`, so assistive technology no longer assumes its results popup is a listbox. Its `aria-expanded` is now `false` while nothing matches and the results grid is hidden, instead of always `true`.
