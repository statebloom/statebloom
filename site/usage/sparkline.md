```html
<sb-sparkline label="Tasks, last 30 days" color="var(--accent-strong)"></sb-sparkline>
```

`data` is a property.

```ts
import { defineSparkline } from '@statebloom/ui/sparkline';

defineSparkline(); // registers <sb-sparkline>

document.querySelector('sb-sparkline')!.data = [3, 5, 4, 8, 9];
```

## Framework

```tsx
<sb-sparkline label="Tasks, last 30 days" color="var(--accent-strong)" data={series} />
```
