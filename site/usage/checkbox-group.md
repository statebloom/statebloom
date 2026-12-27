```html
<sb-checkbox-group label="Plans" name="plans"></sb-checkbox-group>
```

The choices are a property. The element shows nothing until it has them.

```ts
import { defineCheckboxGroup } from '@statebloom/ui/checkbox-group';

defineCheckboxGroup(); // registers <sb-checkbox-group>

const plans = document.querySelector('sb-checkbox-group')!;
plans.items = [
  { checked: true, label: 'Monthly', value: 'monthly' },
  { label: 'Yearly', value: 'yearly' },
];
plans.addEventListener('change', () => save(plans.value));
```

## Framework

```tsx
<sb-checkbox-group
  label="Plans"
  items={items}
  onchange={(event) => save(event.currentTarget.value)}
/>
```
