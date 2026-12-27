`drawer()` slides an `<sb-overlay>` in from an edge and removes it. An element of your own in the page
takes the edge as `placement`.

```html
<sb-overlay heading="Filters" placement="inline-end"></sb-overlay>
```

```ts
import { defineOverlay } from '@statebloom/view/overlays';

defineOverlay(); // registers <sb-overlay>

const filters = document.querySelector('sb-overlay')!;
filters.body = 'No filters yet.';
filters.open = true;
```

## Framework

```tsx
<sb-overlay
  heading="Filters"
  placement="inline-end"
  body="No filters yet."
  open={filtering}
  onoverlay-close={() => setFiltering(false)}
/>
```
