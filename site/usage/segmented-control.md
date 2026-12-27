```html
<sb-toggle-group aria-label="Text style" type="multiple">
  <sb-toggle value="bold">Bold</sb-toggle>
  <sb-toggle value="italic">Italic</sb-toggle>
</sb-toggle-group>
```

```ts
import { defineToggleGroup } from '@statebloom/view/primitives';

defineToggleGroup(); // registers <sb-toggle-group>
```
