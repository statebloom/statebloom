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

## Framework
