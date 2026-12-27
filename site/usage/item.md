```html
<sb-item heading="Weekly report" description="Updated today"></sb-item>
```

```ts
import { defineItem } from '@statebloom/ui/item';

defineItem(); // registers <sb-item>
```

`media` and `actions` are properties.

## Framework

```tsx
<sb-item heading={report.title} description={report.summary} />
```
