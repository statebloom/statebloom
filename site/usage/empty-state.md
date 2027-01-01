```html
<sb-empty-state heading="No members yet" heading-level="2" description="Invite someone to start."></sb-empty-state>
```

Nothing shows before scripts load.

```ts
import { defineEmptyState } from '@statebloom/ui/empty-state';

defineEmptyState(); // registers <sb-empty-state>
```

`icon` and `action` are properties.

## Framework
