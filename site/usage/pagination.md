```html
<sb-pagination page="1" page-count="8"></sb-pagination>
```

```ts
import { definePagination } from '@statebloom/ui/pagination';

definePagination(); // registers <sb-pagination>

document.querySelector('sb-pagination')!.addEventListener('page-change', (event) => show(event.detail.page));
```

The element goes to the page the user chose before it fires `page-change`.

## Framework

```tsx
<sb-pagination page={page} page-count={8} onpage-change={(event) => setPage(event.detail.page)} />
```
