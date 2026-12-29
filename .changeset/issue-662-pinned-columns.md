---
'@statebloom/view': minor
---

A column of a list or table can stay in view while the others scroll sideways (#662). Set `pinned: true` on
the column that names the row:

```ts
table.columns = [
  { key: 'title', header: 'Task', cell: (task) => task.title, pinned: true },
  { key: 'owner', header: 'Owner', cell: (task) => task.owner },
];
```

It stays at the start edge in both text directions, in the header and in the rows, and is always rendered. The
keys bring the active cell into view beside it. The checkboxes of `selectionColumn` stay with it. While the
pinned columns together take more than half of the width of the grid, they scroll with the others.

Declare pinned columns before the others. One that comes later is not pinned, and development builds say so
(SB413).

A pinned cell has the background `--sb-surface`, or the system color `Canvas` on a page without that token. If
some of your rows have another background, set `--sb-surface` on them to that color.

The keys now show the start of an active cell that is wider than the grid also from right to left.
