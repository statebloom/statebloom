Write the range input yourself, for one thumb. It owns its value, and it works before scripts load.

```html
<sb-slider>
  <label>Volume <input type="range" name="volume" min="0" max="100" value="40" /></label>
</sb-slider>
```

Or write attributes, and the element renders the slider. `mode="range"` gives two thumbs, in this form only. Nothing shows before scripts load.

```html
<sb-slider label="Volume" name="volume" value="40"></sb-slider>
```

```ts
import { defineSlider } from '@statebloom/ui/slider';

defineSlider(); // registers <sb-slider>
```

For one thumb, prefer the first form. `mode="range"` has no such form: without scripts, give two inputs in a `<noscript>` beside the element. The slider submits `<name>-lower` and `<name>-upper`:

```html
<sb-slider label="Price" name="price" mode="range"></sb-slider>
<noscript>
  <fieldset>
    <legend>Price</legend>
    <label>From <input type="range" name="price-lower" min="0" max="100" value="20" /></label>
    <label>To <input type="range" name="price-upper" min="0" max="100" value="80" /></label>
  </fieldset>
</noscript>
```

## Framework
