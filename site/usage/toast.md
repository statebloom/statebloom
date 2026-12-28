```html
<sb-toaster></sb-toaster>
```

```ts
import { defineToaster } from '@statebloom/view/overlays';

defineToaster(); // registers <sb-toaster>
```

```ts
import { toast } from '@statebloom/view/overlays';

toast.success('Project saved.');
```
