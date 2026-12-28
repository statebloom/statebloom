```html
<sb-menubar aria-label="Editor">
  <button type="button" data-menubar-item>File</button>
  <div data-menu-content>
    <button type="button" data-menu-item>New file</button>
  </div>
</sb-menubar>
```

```ts
import { defineMenubar } from '@statebloom/view/overlays';

defineMenubar(); // registers <sb-menubar>
```
