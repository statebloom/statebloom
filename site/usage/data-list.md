```html
<sb-data-list></sb-data-list>
```

The list has one option, a property, so it shows nothing before scripts load.

```ts
import { defineDataList } from '@statebloom/ui/data-list';

defineDataList(); // registers <sb-data-list>

document.querySelector('sb-data-list')!.items = [
  { term: 'Status', values: ['Active'] },
  { term: 'Owner', values: ['Ada Lovelace'] },
];
```

Without scripts, write the list as HTML in a `<noscript>` beside the element:

```html
<sb-data-list></sb-data-list>
<noscript>
  <dl>
    <dt>Status</dt>
    <dd>Active</dd>
    <dt>Owner</dt>
    <dd>Ada Lovelace</dd>
  </dl>
</noscript>
```

## Framework
