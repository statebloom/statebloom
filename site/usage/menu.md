```html
<sb-menu>
  <button type="button" data-menu-trigger>Actions</button>
  <div data-menu-content>
    <button type="button" data-menu-item>Rename</button>
    <button type="button" data-menu-item>Delete</button>
  </div>
</sb-menu>
```

```ts
import { defineMenu } from '@statebloom/view/overlays';

defineMenu(); // registers <sb-menu>
```
