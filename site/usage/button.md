Write the `<button>` or `<a href>` yourself, and the element gives it its look. It keeps its own
type, events and place in the form, and it works before scripts load.

```html
<sb-button tone="info"><button type="submit">Save</button></sb-button>
```

Or write attributes, and the element renders the button. Nothing shows before scripts load.

```html
<sb-button tone="info" type="submit" label="Save"></sb-button>
```

```ts
import { defineButton } from '@statebloom/ui/button';

defineButton(); // registers <sb-button>
```

## Framework

```tsx
<sb-button tone="info">
  <button type="button" onClick={save}>
    Save
  </button>
</sb-button>
```
