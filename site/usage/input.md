Write the `<input>` yourself. It owns its value, validation and events, and it works before scripts load.
The element styles it and adds the hint and the error.

```html
<sb-input hint="We never share it">
  <label>Email <input name="email" type="email" required /></label>
</sb-input>
```

**A hint or a server error that shows without scripts** is a `<p>` of your own inside the tag, outside the
`<label>`, named by the control's `aria-describedby`. Leave out `hint=` and `error-message=` for that text, or it
shows twice. For a refused value, write `invalid` on the tag, `aria-invalid="true"` on the control, and the
error last. Your page owns the text: remove it, with both attributes, once the value is fixed.

```html
<sb-input invalid>
  <label
    >Email
    <input name="email" type="email" aria-invalid="true" aria-describedby="email-hint email-error"
  /></label>
  <p id="email-hint">We never share it.</p>
  <p id="email-error">Enter a full email address.</p>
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

**For a number, use [`sb-number-input`](/components/number-input/).** You can write `<input type="number">` inside
`sb-input`, and the browser then decides how it reads. In Chromium and WebKit a typed `1,5` becomes 15, without
an error, and in Chromium the wheel can change the value.

## Framework

`defaultValue` starts the field and survives a render. React cannot reject an edit through `value` on the tag; write the `<input>` inside the tag for that.
