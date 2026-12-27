```html
<sb-date-picker label="Due" name="due" value="2026-01-31"></sb-date-picker>
```

The element renders the field, so nothing shows before scripts load.

```ts
import { defineDatePicker } from '@statebloom/ui/date-picker';

defineDatePicker(); // registers <sb-date-picker>

const due = document.querySelector('sb-date-picker')!;
due.addEventListener('change', () => save(due.value));
```

## Framework

The `value` attribute and `defaultValue` set the starting date.

```tsx
<sb-date-picker
  label="Due"
  name="due"
  defaultValue={task.due}
  onchange={(event) => save(event.currentTarget.value)}
/>
```
