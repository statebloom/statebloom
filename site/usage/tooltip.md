```html
<sb-tooltip>
  <button type="button" data-tooltip-trigger aria-label="Refresh">&#8635;</button>
  <div data-tooltip-content>Refresh the list</div>
</sb-tooltip>
```

Without scripts the text shows beside the button, where it can still be read. The `aria-label` names the button in
either case.

```ts
import { defineTooltip } from '@statebloom/view/overlays';

defineTooltip(); // registers <sb-tooltip>
```
