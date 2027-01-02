```html
<sb-context-menu>
  <button type="button" data-context-menu-trigger popovertarget="report-menu">Quarterly report</button>
  <div id="report-menu" data-context-menu-content popover aria-label="Quarterly report">
    <a href="/reports/q3" data-context-menu-item>Open</a>
    <button type="button" data-context-menu-item>Rename</button>
  </div>
</sb-context-menu>
```

No browser opens a menu of yours on a right-click without scripts. A button as the trigger, with the browser's own
`popover` and `popovertarget`, opens and closes the menu with a click until the element is defined, and its links work.

An area that is no button, such as a row or a canvas, cannot do that. Leave `popover` off its menu, so that the items
show beside it, and write them as links where you can:

```html
<sb-context-menu>
  <div data-context-menu-trigger>Site plan</div>
  <div data-context-menu-content aria-label="Site plan">
    <a href="/plans/42/history" data-context-menu-item>History</a>
  </div>
</sb-context-menu>
```

```ts
import { defineContextMenu } from '@statebloom/view/overlays';

defineContextMenu(); // registers <sb-context-menu>
```
