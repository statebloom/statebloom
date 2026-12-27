Write the checkbox yourself. It submits and validates itself, and it works before scripts load.

```html
<sb-checkbox>
  <label><input type="checkbox" name="terms" required /> I accept the terms</label>
</sb-checkbox>
```

Or write attributes, and the element renders the box.

```html
<sb-checkbox label="I accept the terms" name="terms" required></sb-checkbox>
```

```ts
import { defineCheckbox } from '@statebloom/ui/checkbox';

defineCheckbox(); // registers <sb-checkbox>
```

## Framework

`defaultChecked` is the starting state and survives a render. `checked` drives the box.

```tsx
<sb-checkbox
  label="I accept the terms"
  name="terms"
  defaultChecked={accepted}
  onchange={(event) => save(event.currentTarget.checked)}
/>
```
