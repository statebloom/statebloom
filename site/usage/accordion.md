```html
<sb-accordion collapsible>
  <sb-accordion-item value="billing" open>
    <h3><sb-accordion-trigger>Billing</sb-accordion-trigger></h3>
    <sb-accordion-panel>Invoices and cards.</sb-accordion-panel>
  </sb-accordion-item>
</sb-accordion>
```

`open` on an item is where it starts, as on `<details>`; the accordion does not update the attribute. To
drive the accordion from script, set `value` or `values`, which win over `open`. With JavaScript off,
every panel shows.

```ts
import { defineAccordion } from '@statebloom/view/primitives';

defineAccordion(); // registers <sb-accordion>
```
