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

Without scripts, give the field under the same name in a `<noscript>` next to the element, which keeps whatever is written inside it. A range submits `<name>-start` and `<name>-end`, so it takes two inputs with those names.

```html
<sb-date-picker label="Due" name="due" value="2026-01-31"></sb-date-picker>
<noscript>
  <label>Due <input type="date" name="due" value="2026-01-31" /></label>
</noscript>
```

## Framework

The `value` attribute and `defaultValue` set the starting date.
