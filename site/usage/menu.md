```html
<sb-menu>
  <button type="button" data-menu-trigger popovertarget="plan-menu">Plan</button>
  <div id="plan-menu" data-menu-content popover>
    <a href="/plans/42/history" data-menu-item>History</a>
    <a href="/plans/42/settings" data-menu-item>Settings</a>
    <button type="button" data-menu-item>Duplicate</button>
  </div>
</sb-menu>
```

Write an item that goes to a page as a link, and one that acts as a button. `popover` and `popovertarget` are the
browser's own: with them the menu opens and closes before scripts load and without them, in the middle of the window,
and its links work. An item whose action is a script does nothing until then. Both attributes are optional. Without
them the items show on the page until the element is defined.

Leave both off a submenu. Its items then show in the open menu, under the item they belong to.

```ts
import { defineMenu } from '@statebloom/view/overlays';

defineMenu(); // registers <sb-menu>
```
