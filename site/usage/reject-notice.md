```html
<sb-reject-notice></sb-reject-notice>
```

The list, the store and `reapply` are properties. The element shows nothing until it has all three.

```ts
import { defineRejectNotice } from '@statebloom/ui/reject-notice';

defineRejectNotice(); // registers <sb-reject-notice>

Object.assign(document.querySelector('sb-reject-notice')!, {
  rejects: store.log.rejects,
  store,
  reapply: (reject) => store.update(reject.entityId, reject.change),
});
```

## Framework

```tsx
<sb-reject-notice rejects={rejects} store={store} reapply={reapply} />
```
