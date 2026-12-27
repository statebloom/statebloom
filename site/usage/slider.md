Write the range input yourself, for one thumb. It owns its value, and it works before scripts load.

```html
<sb-slider>
  <label>Volume <input type="range" name="volume" min="0" max="100" value="40" /></label>
</sb-slider>
```

Or write attributes, and the element renders the slider. `mode="range"` gives two thumbs, in this form only.

```html
<sb-slider label="Volume" name="volume" value="40"></sb-slider>
```

```ts
import { defineSlider } from '@statebloom/ui/slider';

defineSlider(); // registers <sb-slider>
```

## Framework

```tsx
<sb-slider
  label="Volume"
  name="volume"
  defaultValue={volume}
  onchange={(event) => save(event.currentTarget.value)}
/>
```
