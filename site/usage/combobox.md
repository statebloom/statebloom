```html
<sb-combobox label="City" name="city" required></sb-combobox>
```

Nothing shows before scripts load.

The options are a property.

```ts
import { defineCombobox } from '@statebloom/view/overlays';

defineCombobox(); // registers <sb-combobox>

const city = document.querySelector('sb-combobox')!;
city.options = [
  { label: 'Bergen', value: 'bgo' },
  { label: 'Oslo', value: 'osl' },
];
city.addEventListener('change', () => save(city.value));
```

Without scripts, give a `<select>` in a `<noscript>` next to the element. A `<datalist>` would take any text, so it is not the same field:

```html
<sb-combobox label="City" name="city" required></sb-combobox>
<noscript>
  <label>City
    <select name="city" required>
      <option value="">Choose a city</option>
      <option value="bgo">Bergen</option>
      <option value="osl">Oslo</option>
    </select>
  </label>
</noscript>
```

## Framework
