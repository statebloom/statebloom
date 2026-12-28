---
'@statebloom/view': patch
---

When the result of a `createVirtualList` or `createTable` grid shrinks, the cursor and the start of a Shift
selection now stay on rows that exist. Before, Shift with a move key could select ranks past the end, and
Enter could activate a row that was gone (#754).
