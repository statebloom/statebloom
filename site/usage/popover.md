```html
<sb-popover>
  <button type="button" data-popover-trigger>Share</button>
  <div data-popover-content aria-label="Share">
    <button type="button">Copy link</button>
  </div>
</sb-popover>
```

```ts
import { definePopover } from '@statebloom/view/overlays';

definePopover(); // registers <sb-popover>
```
