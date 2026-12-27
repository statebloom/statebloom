```html
<sb-progress label="Uploading" value="30"></sb-progress>
```

```ts
import { defineProgress } from '@statebloom/ui/progress';

defineProgress(); // registers <sb-progress>
```

## Framework

```tsx
<sb-progress label="Uploading" value={percent} />
```
