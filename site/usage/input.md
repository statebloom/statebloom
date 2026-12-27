Write the `<input>` yourself. It owns its value, validation and events, and it works before scripts load.
The element styles it and adds the hint and the error.

```html
<sb-input hint="We never share it">
  <label>Email <input name="email" type="email" required /></label>
</sb-input>
```

Or write attributes, and the element renders the field. Nothing shows before scripts load.

```html
<sb-input label="Email" name="email" type="email" required></sb-input>
```

```ts
import { defineInput } from '@statebloom/ui/input';

defineInput(); // registers <sb-input>
```

## Framework

`defaultValue` starts the field and survives a render. React cannot reject an edit through `value` on the tag; write the `<input>` inside the tag for that.

```tsx
<sb-input hint="We never share it">
  <label>
    Email <input name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
  </label>
</sb-input>

<sb-input label="Email" name="email" defaultValue={user.email} />
```
