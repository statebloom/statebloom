```html
<sb-data-list></sb-data-list>
```

The list has one option, a property, so it shows nothing before scripts load.

```ts
import { defineDataList } from '@statebloom/ui/data-list';

defineDataList(); // registers <sb-data-list>

document.querySelector('sb-data-list')!.items = [
  { term: 'Status', values: ['Active'] },
  { term: 'Owner', values: ['Ada Lovelace'] },
];
```

## Framework

```tsx
<sb-data-list items={details} />
```
