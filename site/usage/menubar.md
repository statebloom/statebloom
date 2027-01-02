```html
<sb-menubar aria-label="Editor">
  <button type="button" data-menubar-item popovertarget="file-menu">File</button>
  <div id="file-menu" data-menu-content popover>
    <a href="/files/new" data-menu-item>New file</a>
    <button type="button" data-menu-item>Save</button>
  </div>
  <button type="button" data-menubar-item popovertarget="help-menu">Help</button>
  <div id="help-menu" data-menu-content popover>
    <a href="/help/keys" data-menu-item>Keyboard shortcuts</a>
  </div>
</sb-menubar>
```

`popover` and `popovertarget` are the browser's own, and optional. With them each menu opens and closes before scripts
load and without them, and its links work. See [Menu](/components/menu/).

```ts
import { defineMenubar } from '@statebloom/view/overlays';

defineMenubar(); // registers <sb-menubar>
```
