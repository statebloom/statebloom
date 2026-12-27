```html
<sb-context-menu>
  <div data-context-menu-trigger tabindex="0" aria-label="Canvas">Right-click the canvas</div>
  <div data-context-menu-content aria-label="Canvas">
    <button type="button" data-context-menu-item>Paste</button>
  </div>
</sb-context-menu>
```

```ts
import { defineContextMenu } from '@statebloom/view/overlays';

defineContextMenu(); // registers <sb-context-menu>
```
