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

As in a dialog, the actions of `drawer()` stay in view under the content, `rootClass` styles the panel,
and `--sb-overlay-padding` sets its padding.

## Framework
