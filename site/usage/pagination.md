```html
<sb-pagination page="1" page-count="8"></sb-pagination>
```

Nothing shows before scripts load.

```ts
import { definePagination } from '@statebloom/ui/pagination';

definePagination(); // registers <sb-pagination>

document.querySelector('sb-pagination')!.addEventListener('page-change', (event) => show(event.detail.page));
```

The element goes to the page the user chose before it fires `page-change`, and announces it politely,
as in "Page 3 of 8". Set `silent` when your application announces the change itself.

## Framework
