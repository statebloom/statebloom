The element shows and reads the number as the user's locale writes it, and submits plain text (`1234.5`) in
every locale. Nothing shows before scripts load.

```html
<sb-number-input label="Weight" name="weight" min="0" step="0.5" value="2.5"></sb-number-input>
```

```ts
import { defineNumberInput } from '@statebloom/ui/number-input';

defineNumberInput(); // registers <sb-number-input>
```

`value` is a number, or `null` for an empty field and for text that is not a number. Such text stays in the
field with a message, and the form is invalid.

**Use it for amounts.** A card number, a postal code or a year is text made of digits: use
[`sb-input`](/components/input/) with `inputmode="numeric"`. A number loses zeros in front and has no more
than about 15 digits.

**Not tested with a screen reader yet.** The role is `spinbutton` on a text field. Neither NVDA nor VoiceOver
has been tried with it, and no phone.

## Framework

`defaultValue` starts the field and survives a render. Its type is a number, so in React write `defaultValue={4}`.
