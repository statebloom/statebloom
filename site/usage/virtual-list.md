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

## Framework
