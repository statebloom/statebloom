Write the checkbox yourself. The element draws it as a switch and gives it `role="switch"`. It submits
itself and works before scripts load.

```html
<sb-switch>
  <label>Alerts <input type="checkbox" name="alerts" checked /></label>
</sb-switch>
```

**A hint or a server error that shows without scripts** is a `<p>` of your own inside the tag, outside the
`<label>`, named by the control's `aria-describedby`. Leave out `error-message=` for that text, or it shows
twice. For a refused value, write `invalid` on the tag, `aria-invalid="true"` on the control, and the error
last.

```html
<sb-switch invalid>
  <label
    >Alerts
    <input type="checkbox" name="alerts" aria-invalid="true" aria-describedby="alerts-hint alerts-error"
  /></label>
  <p id="alerts-hint">We send one a day.</p>
  <p id="alerts-error">Turn alerts on to use this plan.</p>
</sb-switch>
```

Or write attributes, and the element renders the switch. Nothing shows before scripts load.

```html
<sb-switch label="Alerts" name="alerts" checked></sb-switch>
```

```ts
import { defineSwitch } from '@statebloom/ui/switch';

defineSwitch(); // registers <sb-switch>
```

## Framework

`defaultChecked` is the starting state. `checked` drives the switch.
