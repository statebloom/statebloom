```html
<sb-error-state message="Members did not load." action-label="Retry"></sb-error-state>
```

Nothing shows before scripts load.

```ts
import { defineErrorState } from '@statebloom/ui/error-state';

defineErrorState(); // registers <sb-error-state>

document.querySelector('sb-error-state')!.addEventListener('action-activate', (event) => {
  if (event.detail.action === 'primary') retry();
});
```

It is always `role="alert"`, so it is announced at once. For a message that is no failure, or one the user
can close, use [`sb-callout`](/components/callout/).

## Framework
