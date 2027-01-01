```html
<sb-empty-state heading="No members yet" heading-level="2" description="Invite someone to start."></sb-empty-state>
```

Written this way, nothing shows before scripts load.

To have the message without scripts, write its lines inside the tag and mark each with `data-empty-state-heading`, `-description`, `-icon` and `-action`. The heading
decides the form. The tag is then the box, the element styles your lines where they are, and the text
attributes have no effect.

```html
<sb-empty-state>
  <h2 data-empty-state-heading>No members yet</h2>
  <p data-empty-state-description>Invite someone to start.</p>
  <div data-empty-state-action><a href="/invite">Invite</a></div>
</sb-empty-state>
```

```ts
import { defineEmptyState } from '@statebloom/ui/empty-state';

defineEmptyState(); // registers <sb-empty-state>
```

`icon` and `action` are properties.

## Framework
