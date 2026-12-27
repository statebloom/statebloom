---
'@statebloom/view': minor
---

The rows of a list or table can follow the font (#599). `rowHeight` takes a CSS length as well as a
number of pixels, in `<sb-table>`, `<sb-virtual-list>` and their `row-height` attribute, `createTable` and
`createVirtualList`:

```html
<sb-table caption="Tasks" row-height="calc(1lh + 0.75rem)"></sb-table>
```

With `calc(1lh + 0.75rem)` a line of text is not cut at 200% text size or with a reader's own text
spacing. The rows follow a later change of the root size, the grid's font and line height, and a web font
that loads. The README says when to choose a length and when a number.

A new `rowHeight` no longer builds the grid anew. The rows, focus and an open editor stay, and so does the
row at the top; before, the scroll position stayed in pixels and other rows came into view. The handle of
`createVirtualList` has `setRowHeight()` for this. A text that is no length above zero, such as `2.25rm` or
`50%`, is reported once in development (SB410).

**Breaking:** the `rowHeight` property of `VirtualListElement` and `TableElement`, and of the options
types, is `number | string`. Migration: code that calculates with it checks for a number first.
