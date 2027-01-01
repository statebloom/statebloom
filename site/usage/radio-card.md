```html
<sb-radio-group aria-label="Plan" name="plan" value="monthly">
  <sb-radio value="monthly">Monthly</sb-radio>
  <sb-radio value="yearly">Yearly</sb-radio>
</sb-radio-group>
```

Before scripts load, the options show as plain text and none can be chosen or submitted.

```ts
import { defineRadioGroup } from '@statebloom/view/primitives';

defineRadioGroup(); // registers <sb-radio-group>
```
