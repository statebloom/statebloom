```html
<sb-resizable aria-label="Resize the file list" value="30" min="20" max="60">
  <div data-resizable-pane>Files</div>
  <div data-resizable-handle></div>
  <div data-resizable-pane>Editor</div>
</sb-resizable>
```

```ts
import { defineResizable } from '@statebloom/view/primitives';

defineResizable(); // registers <sb-resizable>
```
