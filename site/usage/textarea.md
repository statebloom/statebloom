Write the `<textarea>` yourself. It owns its value, and it works before scripts load.

```html
<sb-textarea hint="Markdown works">
  <label>Note <textarea name="note" rows="4"></textarea></label>
</sb-textarea>
```

Or write attributes, and the element renders the field.

```html
<sb-textarea label="Note" name="note" rows="4"></sb-textarea>
```

```ts
import { defineTextarea } from '@statebloom/ui/textarea';

defineTextarea(); // registers <sb-textarea>
```

## Framework

```tsx
<sb-textarea
  label="Note"
  name="note"
  defaultValue={task.note}
  onchange={(event) => save(event.currentTarget.value)}
/>
```
