---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** a dialog or drawer whose text is longer than the panel now opens at the top of the text,
with the focus on the close button. Before, `dialog()`, `alertDialog()`, `drawer()` and `sb-overlay`
focused the first Tab stop of the body even when it was below the fold, so a text with one action
opened scrolled to its end, on that action. A dialog that fits focuses the same element as before,
and `initialFocus` and `autofocus` work as before. Migration: to keep the focus on an element further
down, name it in `initialFocus`. (#665)
