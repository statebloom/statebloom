```html
<sb-virtual-list label="Tasks" row-height="calc(1lh + 0.75rem)"></sb-virtual-list>
```

Nothing shows before scripts load.

The columns, the rows and `rowId` are properties. Give the tag a height.

```ts
import { defineVirtualList } from '@statebloom/view/virtual-list';

defineVirtualList(); // registers <sb-virtual-list>

const list = document.querySelector('sb-virtual-list')!;
list.columns = [{ cell: (task) => task.title, header: 'Task', key: 'title' }];
list.rowId = (task) => task.id;
list.rows = tasks;
```

Without scripts, a server that has the rows can write them in a `<noscript>` beside the element, as a table or a list. Write a first page of them with links to the others, since a long list is what this element is for.

```html
<sb-virtual-list label="Tasks" row-height="calc(1lh + 0.75rem)"></sb-virtual-list>
<noscript>
  <ul aria-label="Tasks">
    <li>Pour the slab</li>
  </ul>
  <a href="/tasks?page=2">More tasks</a>
</noscript>
```

**Rows the user can move.** With `reorder-column` each row has a handle. The user drags the row by it or opens its menu,
and <kbd>Alt</kbd> with <kbd>↑</kbd> or <kbd>↓</kbd> moves the cursor row. Switch it on once, before the first grid:

```html
<sb-virtual-list label="Tasks" row-height="calc(1lh + 0.75rem)" reorder-column></sb-virtual-list>
```

```ts
import { enableReorderableRows } from '@statebloom/view/reorderable-rows';
import { defineVirtualList } from '@statebloom/view/virtual-list';

enableReorderableRows();
defineVirtualList(); // registers <sb-virtual-list>

const list = document.querySelector('sb-virtual-list')!;
list.columns = [{ cell: (task) => task.title, header: 'Task', key: 'title' }];
list.rowId = (task) => task.id;
list.rowLabel = (task) => task.title; // names the handles
list.rows = tasks;
list.addEventListener('item-move', ({ detail: { id, previousId } }) => {
  const others = list.rows.filter((task) => task.id !== id);
  const at = others.findIndex((task) => task.id === previousId) + 1; // 0 when previousId is null
  const moved = list.rows.find((task) => task.id === id)!;
  list.rows = others.toSpliced(at, 0, moved);
});
list.commitMove = async ({ id, nextId, previousId }) => {
  const body = JSON.stringify({ nextId, previousId });
  const response = await fetch(`/tasks/${id}/position`, { method: 'POST', body });
  if (!response.ok) throw new Error('The task was not moved.');
};
```

The element reports the move and your page shows the new order. When `commitMove` throws or rejects, the row goes back
and a screen reader user is told. [Recipes](/recipes/#order-that-the-user-sets) says how to store the order. If you load a
part of the rows, `previousId` or `nextId` is `undefined` for a neighbour that is not loaded, and `null` when there is
none. The handles are the first column for a mouse, and the last on a touch screen.

## Framework
