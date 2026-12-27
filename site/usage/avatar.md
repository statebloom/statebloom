```html
<sb-avatar alt="Maya Okafor" initials="MO"></sb-avatar>
```

```ts
import { defineAvatar } from '@statebloom/ui/avatar';

defineAvatar(); // registers <sb-avatar>
```

## Framework

```tsx
<sb-avatar alt={member.name} initials={member.initials} src={member.photo} />
```
