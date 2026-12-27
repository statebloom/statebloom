```html
<sb-command label="Commands" placeholder="Type a command"></sb-command>
```

The entries are a property.

```ts
import { defineCommand } from '@statebloom/view/overlays';

defineCommand(); // registers <sb-command>

const palette = document.querySelector('sb-command')!;
palette.items = [{ id: 'new', label: 'New project' }];
palette.addEventListener('item-activate', (event) => run(event.detail.item.id));
```

## Framework

```tsx
<sb-command
  label="Commands"
  items={commands}
  onitem-activate={(event) => run(event.detail.item.id)}
/>
```
