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

The `footer` property holds what stays in view under a long body, such as the actions. `dialog()` puts
its `actions` there.

For the panel itself, give `dialog()` a `rootClass`, or set `root-class` on the element. The token
`--sb-overlay-padding` sets the padding of every dialog and drawer.

## Framework
