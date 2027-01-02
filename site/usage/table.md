```html
<sb-table caption="Tasks" row-height="calc(1lh + 0.75rem)"></sb-table>
```

The columns, the rows and `rowId` are properties. The element shows nothing until it has them. Give the tag a height.

```ts
import { defineTable } from '@statebloom/view/table';

defineTable(); // registers <sb-table>

const table = document.querySelector('sb-table')!;
table.columns = [{ cell: (task) => task.title, header: 'Task', key: 'title' }];
table.rowId = (task) => task.id;
table.rows = tasks;
table.addEventListener('row-activate', (event) => open(event.detail.row));
```

Without scripts, a server that has the rows can write a plain table in a `<noscript>` beside the element. A page that has them only in script has nothing to show, and should say so there.

```html
<sb-table caption="Tasks" row-height="calc(1lh + 0.75rem)"></sb-table>
<noscript>
  <table>
    <caption>Tasks</caption>
    <tr><th scope="col">Task</th></tr>
    <tr><td>Pour the slab</td></tr>
  </table>
</noscript>
```

**Rows the user can move.** With `reorder-column` each row has a handle. The user drags the row by it or opens its menu,
and <kbd>Alt</kbd> with <kbd>↑</kbd> or <kbd>↓</kbd> moves the cursor row. Switch it on once, before the first grid:

```html
<sb-table caption="Tasks" row-height="calc(1lh + 0.75rem)" reorder-column></sb-table>
```

```ts
import { enableReorderableRows } from '@statebloom/view/reorderable-rows';
import { defineTable } from '@statebloom/view/table';

enableReorderableRows();
defineTable(); // registers <sb-table>

const table = document.querySelector('sb-table')!;
table.columns = [{ cell: (task) => task.title, header: 'Task', key: 'title' }];
table.rowId = (task) => task.id;
table.rowLabel = (task) => task.title; // names the handles
table.rows = tasks;
table.addEventListener('item-move', ({ detail: { id, previousId } }) => {
  const others = table.rows.filter((task) => task.id !== id);
  const at = others.findIndex((task) => task.id === previousId) + 1; // 0 when previousId is null
  const moved = table.rows.find((task) => task.id === id)!;
  table.rows = others.toSpliced(at, 0, moved);
});
table.commitMove = async ({ id, nextId, previousId }) => {
  const body = JSON.stringify({ nextId, previousId });
  const response = await fetch(`/tasks/${id}/position`, { method: 'POST', body });
  if (!response.ok) throw new Error('The task was not moved.');
};
```

The element reports the move and your page shows the new order. When `commitMove` throws or rejects, the row goes back
and a screen reader user is told. [Recipes](/recipes/#order-that-the-user-sets) says how to store the order. If you load a
part of the rows, `previousId` or `nextId` is `undefined` for a neighbour that is not loaded, and `null` when there is
none. While the table is sorted, no row can be moved. The handles are the first column for a mouse, and the last on a touch screen.

## Framework
