```html
<sb-popover>
  <button type="button" data-popover-trigger popovertarget="share-panel">Share</button>
  <div id="share-panel" data-popover-content popover aria-label="Share">
    <a href="/plans/42">Link to this plan</a>
  </div>
</sb-popover>
```

`popover` and `popovertarget` are the browser's own: with them the button opens and closes the panel before scripts
load and without them, in the middle of the window. The element puts it beside the button, and keeps it open if it
was. Both attributes are optional. Without them the panel shows on the page until the element is defined.

```ts
import { definePopover } from '@statebloom/view/overlays';

definePopover(); // registers <sb-popover>
```
