```html
<sb-toggle-group aria-label="Text style" multiple>
  <sb-toggle value="bold">Bold</sb-toggle>
  <sb-toggle value="italic">Italic</sb-toggle>
</sb-toggle-group>
```

Before scripts load, the options show as plain text and none can be chosen or submitted.

```ts
import { defineToggleGroup } from '@statebloom/view/primitives';

defineToggleGroup(); // registers <sb-toggle-group>
```
