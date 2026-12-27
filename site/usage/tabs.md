```html
<sb-tabs label="Sections" value="files"></sb-tabs>
```

The tabs are a property.

```ts
import { defineTabs } from '@statebloom/ui/tabs';

defineTabs(); // registers <sb-tabs>

const sections = document.querySelector('sb-tabs')!;
sections.tabs = [
  { content: 'Files', value: 'files' },
  { content: 'Mail', value: 'mail' },
];
sections.addEventListener('change', () => show(sections.value));
```

## Framework

```tsx
<sb-tabs
  label="Sections"
  value={section}
  tabs={sections}
  onchange={(event) => setSection(event.currentTarget.value)}
/>
```
