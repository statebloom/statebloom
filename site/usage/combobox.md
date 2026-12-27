```html
<sb-combobox label="City" name="city" required></sb-combobox>
```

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

```tsx
<sb-combobox
  label="City"
  options={cities}
  defaultValue={user.city}
  onchange={(event) => save(event.currentTarget.value)}
/>
```
