```html
<sb-input-otp label="Code" name="code"></sb-input-otp>
```

```ts
import { defineInputOtp } from '@statebloom/ui/input-otp';

defineInputOtp(); // registers <sb-input-otp>

const code = document.querySelector('sb-input-otp')!;
code.addEventListener('input', () => {
  if (code.value.length === code.length) verify(code.value);
});
```

## Framework

```tsx
<sb-input-otp label="Code" name="code" oninput={(event) => setCode(event.currentTarget.value)} />
```
