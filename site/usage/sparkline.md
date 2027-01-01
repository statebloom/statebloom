```html
<sb-sparkline label="Tasks, last 30 days" color="var(--sb-accent-strong)"></sb-sparkline>
```

Nothing shows before scripts load.

`data` is a property.

```ts
import { defineSparkline } from '@statebloom/ui/sparkline';

defineSparkline(); // registers <sb-sparkline>

document.querySelector('sb-sparkline')!.data = [3, 5, 4, 8, 9];
```

## Framework
