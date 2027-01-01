`openDialog()` creates an `<sb-dialog>` and removes it. To keep a dialog in the page, write the element and
open it. It renders once it has a `heading` and a `body`, and `body` is a property.

```html
<sb-dialog heading="Delete the project?" alert></sb-dialog>
```

Nothing shows before scripts load.

```ts
import { defineDialog } from '@statebloom/view/overlays';

defineDialog(); // registers <sb-dialog>

const confirm = document.querySelector('sb-dialog')!;
confirm.body = 'This removes its tasks too.';
confirm.open = true;
confirm.addEventListener('dialog-close', discardDraft);
```

The `footer` property holds what stays in view under a long body, such as the actions. `openDialog()` puts
its `actions` there.

For the panel itself, give `openDialog()` a `rootClass`, or set `root-class` on the element. The token
`--sb-dialog-padding` sets the padding of every dialog and drawer.

## Framework
