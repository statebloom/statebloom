```html
<sb-progress label="Uploading" value="30"></sb-progress>
```

Nothing shows before scripts load.

```ts
import { defineProgress } from '@statebloom/ui/progress';

defineProgress(); // registers <sb-progress>
```

## Framework
