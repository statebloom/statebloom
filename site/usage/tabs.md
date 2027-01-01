```html
<sb-tabs label="Sections" value="files"></sb-tabs>
```

Nothing shows before scripts load.

The tabs are a property.

```ts
import { defineTabs } from '@statebloom/ui/tabs';

defineTabs(); // registers <sb-tabs>

const sections = document.querySelector('sb-tabs')!;
sections.tabs = [
  { content: 'Files', value: 'files' },
  { content: 'Mail', value: 'mail' },
];
sections.addEventListener('tab-change', () => show(sections.value));
```

## Framework
