Write the checkbox yourself. It submits and validates itself, and it works before scripts load.

```html
<sb-checkbox>
  <label><input type="checkbox" name="terms" required /> I accept the terms</label>
</sb-checkbox>
```

**A hint or a server error that shows without scripts** is a `<p>` of your own inside the tag, outside the
`<label>`, named by the control's `aria-describedby`. Leave out `error-message=` for that text, or it shows
twice. For a refused value, write `invalid` on the tag, `aria-invalid="true"` on the control, and the error
last.

```html
<sb-checkbox invalid>
  <label
    ><input type="checkbox" name="terms" aria-invalid="true" aria-describedby="terms-error" />
    I accept the terms</label
  >
  <p id="terms-error">Accept the terms to continue.</p>
</sb-checkbox>
```

Or write attributes, and the element renders the box. Nothing shows before scripts load.

```html
<sb-checkbox label="I accept the terms" name="terms" required></sb-checkbox>
```

```ts
import { defineCheckbox } from '@statebloom/ui/checkbox';

defineCheckbox(); // registers <sb-checkbox>
```

## Framework

`defaultChecked` is the starting state and survives a render. `checked` drives the box.
