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

For choices that work without scripts, do not use this element: write one [`sb-checkbox`](/components/checkbox/) for each, around your own input, with one `name`, in a `<fieldset>` with a `<legend>`.

## Framework
