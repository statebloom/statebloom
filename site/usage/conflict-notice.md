```html
<sb-conflict-notice></sb-conflict-notice>
```

The list, the store and `keepMine` are properties. The element shows nothing until it has all three.

```ts
import { describeConflict } from '@statebloom/store';
import { defineConflictNotice } from '@statebloom/ui/conflict-notice';

defineConflictNotice(); // registers <sb-conflict-notice>

Object.assign(document.querySelector('sb-conflict-notice')!, {
  // Which fields differ, for each conflict of the store.
  conflicts: store.log.conflicts.map(describeConflict),
  store,
  // Written again against the server's revision. The conflict goes once this is stored.
  keepMine: (conflict) =>
    store.update(conflict.entityId, conflict.change, {
      expectedRevision: conflict.serverRevision,
    }),
});
```

This is a local store. With the synced store, `keepMine` calls `store.emit` and also passes
`conflictIntentId: conflict.intentId`, which tells the store that the user chose this.

## Framework
