```html
<sb-accordion type="single" collapsible>
  <sb-accordion-item value="billing">
    <h3><sb-accordion-trigger>Billing</sb-accordion-trigger></h3>
    <sb-accordion-panel>Invoices and cards.</sb-accordion-panel>
  </sb-accordion-item>
</sb-accordion>
```

```ts
import { defineAccordion } from '@statebloom/view/primitives';

defineAccordion(); // registers <sb-accordion>
```
