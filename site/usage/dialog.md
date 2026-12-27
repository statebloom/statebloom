`dialog()` creates an `<sb-overlay>` and removes it. To keep a dialog in the page, write the element and
open it. It renders once it has a `heading` and a `body`, and `body` is a property.

```html
<sb-overlay heading="Delete the project?" alert></sb-overlay>
```

```ts
import { defineOverlay } from '@statebloom/view/overlays';

defineOverlay(); // registers <sb-overlay>

const confirm = document.querySelector('sb-overlay')!;
confirm.body = 'This removes its tasks too.';
confirm.open = true;
confirm.addEventListener('overlay-close', discardDraft);
```

## Framework

```tsx
<sb-overlay
  heading="Delete the project?"
  body="This removes its tasks too."
  open={asking}
  onoverlay-close={() => setAsking(false)}
/>
```
