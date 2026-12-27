```html
<sb-card size="sm">
  <h3>Riverside Tower</h3>
  <p>12 open tasks</p>
</sb-card>
```

```ts
import { defineCard } from '@statebloom/ui/card';

defineCard(); // registers <sb-card>
```

The children are the card. They stay yours.

## Framework

```tsx
<sb-card size="sm">
  <h3>{project.name}</h3>
</sb-card>
```
