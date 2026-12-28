---
'@statebloom/view': patch
---

A list or table with columns that are wider than the grid now scrolls sideways, in both text
directions, and the keys bring the active cell or header into view. Before, the rows clipped what
did not fit, and no user could reach it. Give columns a minimum width with
`gridTemplateColumns: 'minmax(12rem, 1fr) ...'` (#661).

Header and rows now clip with `overflow: clip` and are positioned with `inset-inline-start`. A
stylesheet that set `min-width` on them to make the grid scroll can drop it: the inline
`min-width: min-content` wins over it, so use `gridTemplateColumns`.
