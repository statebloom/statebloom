```html
<sb-otp-input label="Code" name="code"></sb-otp-input>
```

Nothing shows before scripts load.

```ts
import { defineOtpInput } from '@statebloom/ui/otp-input';

defineOtpInput(); // registers <sb-otp-input>

const code = document.querySelector('sb-otp-input')!;
code.addEventListener('input', () => {
  if (code.value.length === code.length) verify(code.value);
});
```

Without scripts, give the field under the same name in a `<noscript>` next to the element, which keeps whatever is written inside it:

```html
<sb-otp-input label="Code" name="code"></sb-otp-input>
<noscript>
  <label>Code <input name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="6" /></label>
</noscript>
```

## Framework
