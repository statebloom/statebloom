```html
<sb-radio-group aria-label="Plan" name="plan" value="monthly">
  <sb-radio value="monthly">Monthly</sb-radio>
  <sb-radio value="yearly">Yearly</sb-radio>
</sb-radio-group>
```

```ts
import { defineRadioGroup } from '@statebloom/view/primitives';

defineRadioGroup(); // registers <sb-radio-group>
```
