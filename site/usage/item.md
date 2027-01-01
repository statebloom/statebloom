```html
<sb-item heading="Weekly report" description="Updated today"></sb-item>
```

Nothing shows before scripts load.

```ts
import { defineItem } from '@statebloom/ui/item';

defineItem(); // registers <sb-item>
```

`media` and `actions` are properties.

## Framework
