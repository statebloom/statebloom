```html
<sb-tooltip>
  <button type="button" data-tooltip-trigger aria-label="Refresh">&#8635;</button>
  <div data-tooltip-content>Refresh the list</div>
</sb-tooltip>
```

```ts
import { defineTooltip } from '@statebloom/view/overlays';

defineTooltip(); // registers <sb-tooltip>
```
