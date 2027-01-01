```html
<span id="city-label">City</span>
<sb-select name="city">
  <sb-select-trigger aria-labelledby="city-label">Choose a city</sb-select-trigger>
  <sb-select-content aria-labelledby="city-label">
    <sb-select-item value="bgo">Bergen</sb-select-item>
    <sb-select-item value="osl">Oslo</sb-select-item>
  </sb-select-content>
</sb-select>
```

Before scripts load, the options show as plain text and none can be chosen or submitted.

```ts
import { defineSelect } from '@statebloom/view/overlays';

defineSelect(); // registers <sb-select>
```
