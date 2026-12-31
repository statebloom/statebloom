```html
<sb-otp-input label="Code" name="code"></sb-otp-input>
```

```ts
import { defineOtpInput } from '@statebloom/ui/otp-input';

defineOtpInput(); // registers <sb-otp-input>

const code = document.querySelector('sb-otp-input')!;
code.addEventListener('input', () => {
  if (code.value.length === code.length) verify(code.value);
});
```

## Framework
