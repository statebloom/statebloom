```html
<sb-breadcrumb></sb-breadcrumb>
```

The entries are a list, so they are a property. The element shows nothing until it has them.

```ts
import { defineBreadcrumb } from '@statebloom/ui/breadcrumb';

defineBreadcrumb(); // registers <sb-breadcrumb>

const trail = document.querySelector('sb-breadcrumb')!;
trail.items = [{ href: '/', label: 'Home' }, { label: 'Riverside Tower' }];
trail.addEventListener('item-activate', (event) => {
  event.preventDefault(); // stops the link, for a client-side router
  navigate(event.detail.item.href);
});
```

## Framework

```tsx
<sb-breadcrumb items={trail} onitem-activate={open} />
```
