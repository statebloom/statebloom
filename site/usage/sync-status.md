```html
<sb-sync-status offline pending="3"></sb-sync-status>
```

```ts
import { defineSyncStatus } from '@statebloom/ui/sync-status';

defineSyncStatus(); // registers <sb-sync-status>
```

## Framework

```tsx
<sb-sync-status offline={!online} pending={pending} />
```
