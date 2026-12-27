Write the checkbox yourself. The element draws it as a switch and gives it `role="switch"`. It submits
itself and works before scripts load.

```html
<sb-switch>
  <label>Alerts <input type="checkbox" name="alerts" checked /></label>
</sb-switch>
```

Or write attributes, and the element renders the switch.

```html
<sb-switch label="Alerts" name="alerts" checked></sb-switch>
```

```ts
import { defineSwitch } from '@statebloom/ui/switch';

defineSwitch(); // registers <sb-switch>
```

## Framework

`defaultChecked` is the starting state. `checked` drives the switch.

```tsx
<sb-switch
  label="Alerts"
  name="alerts"
  defaultChecked={alerts}
  onchange={(event) => save(event.currentTarget.checked)}
/>
```
