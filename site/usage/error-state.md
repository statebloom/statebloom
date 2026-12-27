```html
<sb-error-state message="Members did not load." action-label="Retry"></sb-error-state>
```

```ts
import { defineErrorState } from '@statebloom/ui/errorState';

defineErrorState(); // registers <sb-error-state>

document.querySelector('sb-error-state')!.addEventListener('action-activate', (event) => {
  if (event.detail.action === 'primary') retry();
});
```

## Framework

```tsx
<sb-error-state message="Members did not load." action-label="Retry" onaction-activate={retry} />
```
