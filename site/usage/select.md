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

Written this way, the options show as plain text before scripts load and none can be chosen or submitted.

For a field that works without scripts, write a `<select>` in place of the parts. It stays a native select, with
the browser's own popup, and the element reads and writes it:

```html
<sb-select>
  <label>City
    <select name="city" required>
      <option value="">Choose a city</option>
      <option value="bgo">Bergen</option>
      <option value="osl">Oslo</option>
    </select>
  </label>
</sb-select>
```

```ts
import { defineSelect } from '@statebloom/view/overlays';

defineSelect(); // registers <sb-select>
```
