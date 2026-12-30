---
'@statebloom/view': minor
---

**Breaking:** the header and body cells of `createVirtualList` and `createTable` are one line each and
end in an ellipsis where the text does not fit, instead of wrapping and being cut off at the row's
fixed height (WCAG 1.4.12). Migration: give the full value of a truncated cell elsewhere, such as the
detail `onActivate` opens; a cell that renders several lines in a tall row sets `white-space: normal`
on its own element.

`aria-activedescendant` no longer names a row that is not rendered. It is removed while the cursor row
is scrolled out of view or not yet loaded, and set again when the row is rendered (#400).
