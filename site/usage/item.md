```html
<sb-item heading="Weekly report" description="Updated today"></sb-item>
```

Written this way, nothing shows before scripts load.

To have the message without scripts, write its lines inside the tag and mark each with `data-item-heading`, `-description`, `-media` and `-actions`. The heading
decides the form. The tag is then the box, the element styles your lines where they are, and the text
attributes have no effect.

```html
<sb-item>
  <p data-item-heading>Weekly report</p>
  <p data-item-description>Updated today</p>
</sb-item>
```

```ts
import { defineItem } from '@statebloom/ui/item';

defineItem(); // registers <sb-item>
```

`media` and `actions` are properties.

## Framework
