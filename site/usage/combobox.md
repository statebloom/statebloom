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

## Framework
