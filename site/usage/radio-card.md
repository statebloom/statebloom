```html
<sb-radio-group aria-label="Plan" name="plan" value="monthly">
  <sb-radio value="monthly">Monthly</sb-radio>
  <sb-radio value="yearly">Yearly</sb-radio>
</sb-radio-group>
```

Written this way, the options show as plain text before scripts load and none can be chosen or submitted.

For a group that works without scripts, write the radios inside. They own the value, the keys and the
submission, and each `<sb-radio>` around one shows `:state(checked)` and `:state(disabled)`:

```html
<sb-radio-group aria-label="Plan">
  <sb-radio><label><input type="radio" name="plan" value="monthly" checked /> Monthly</label></sb-radio>
  <sb-radio><label><input type="radio" name="plan" value="yearly" /> Yearly</label></sb-radio>
</sb-radio-group>
```

With `radioCardClass()` on each `<sb-radio>`, the radio is out of sight and the card looks as it does without
one, also before scripts load.

Give the group a `<fieldset>` and `<legend>` around it if its name has to show without scripts.

```ts
import { defineRadioGroup } from '@statebloom/view/primitives';

defineRadioGroup(); // registers <sb-radio-group>
```
