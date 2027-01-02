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

## Framework
