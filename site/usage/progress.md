```html
<sb-progress label="Uploading" value="30"></sb-progress>
```

Nothing shows before scripts load.

```ts
import { defineProgress } from '@statebloom/ui/progress';

defineProgress(); // registers <sb-progress>
```

Without scripts, a server that knows the value can write a `<progress>` in a `<noscript>` beside the element:

```html
<sb-progress label="Uploading" value="30"></sb-progress>
<noscript>
  <label>Uploading <progress max="100" value="30">30%</progress></label>
</noscript>
```

## Framework
