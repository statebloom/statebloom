```html
<sb-badge tone="info">3 pending</sb-badge>
```

```ts
import { defineBadge } from '@statebloom/ui/badge';

defineBadge(); // registers <sb-badge>
```

The children are the badge. They stay yours, before and after the element is defined.

## Framework

```tsx
<sb-badge tone="info">{pending} pending</sb-badge>
```
