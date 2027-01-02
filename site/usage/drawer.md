`openDrawer()` slides an `<sb-dialog>` in from an edge and removes it. An element of your own in the page
takes the edge as `placement`.

```html
<sb-dialog heading="Filters" placement="inline-end"></sb-dialog>
```

Nothing shows before scripts load.

```ts
import { defineDialog } from '@statebloom/view/overlays';

defineDialog(); // registers <sb-dialog>

const filters = document.querySelector('sb-dialog')!;
filters.body = 'No filters yet.';
filters.open = true;
```

As in a dialog, the actions of `openDrawer()` stay in view under the content, `rootClass` styles the panel,
and `--sb-dialog-padding` sets its padding.

`swipeable` lets a finger swipe the drawer back out through its edge, on a touch screen:

```ts
import { openDrawer } from '@statebloom/ui/drawer';

const filters = openDrawer({
  placement: 'block-end',
  swipeable: true,
  heading: 'Filters',
  onClose: () => filters.dispose(),
});
```

The close button, Escape and a tap outside still close it. With reduced motion the drawer does not follow the
finger, and fades out after the swipe. A `persistent` drawer cannot be swiped away, so use that option for a form
whose input would be lost.

A drawer has no fallback: a script opens it, and its button does nothing without one. Give what has to be reached without scripts a page of its own, and link to it in a `<noscript>`:

```html
<sb-dialog heading="Filters" placement="inline-end"></sb-dialog>
<noscript><a href="/project/delete">Delete the project</a></noscript>
```

## Framework
