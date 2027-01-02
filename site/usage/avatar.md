```html
<sb-avatar alt="Maya Okafor" initials="MO"></sb-avatar>
```

Written this way, nothing shows before scripts load.

To have the picture and its text without scripts, write the `<img>` inside the tag, with its size. `alt`
and `src` are then the image's own. When the image fails to load, the element hides it and shows the
initials.

```html
<sb-avatar initials="MO">
  <img src="/maya.jpg" alt="Maya Okafor" width="40" height="40" />
</sb-avatar>
```

```ts
import { defineAvatar } from '@statebloom/ui/avatar';

defineAvatar(); // registers <sb-avatar>
```

## Framework
