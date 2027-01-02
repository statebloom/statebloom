```html
<sb-toggle-group aria-label="Text style" multiple>
  <sb-toggle value="bold">Bold</sb-toggle>
  <sb-toggle value="italic">Italic</sb-toggle>
</sb-toggle-group>
```

Written this way, the options show as plain text before scripts load and none can be chosen or submitted.

For a group that works without scripts, write the controls inside: checkboxes when several can be chosen, radios
with one `name` when only one can. They own the value, the keys and the submission, and each `<sb-toggle>` around
one shows `:state(on)` and `:state(disabled)`:

```html
<sb-toggle-group aria-label="Text style">
  <sb-toggle><label><input type="checkbox" name="style" value="bold" checked /> Bold</label></sb-toggle>
  <sb-toggle><label><input type="checkbox" name="style" value="italic" /> Italic</label></sb-toggle>
</sb-toggle-group>
```

With `segmentedItemClass()` on each `<sb-toggle>`, the control is out of sight and the item looks as it does
without one, also before scripts load; without the class the control stays visible. A radio that is chosen
cannot be cleared by pressing it again. `input` and `change`
come from the control, so a listener on the group reads `event.currentTarget.values`. Give the group a `<fieldset>`
and `<legend>` around it if its name has to show without scripts.

```ts
import { defineToggleGroup } from '@statebloom/view/primitives';

defineToggleGroup(); // registers <sb-toggle-group>
```
