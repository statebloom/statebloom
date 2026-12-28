```html
<sb-card size="sm">
  <h3>Riverside Tower</h3>
  <p>12 open tasks</p>
</sb-card>
```

```ts
import { defineCard } from '@statebloom/ui/card';

defineCard(); // registers <sb-card>
```

The children are the card. They stay yours.

A child with a hook is a region. The media reaches the edges and is clipped to the corners, and the
footer has a line above it:

```html
<sb-card>
  <img data-card-media src="tower.jpg" alt="" />
  <div data-card-header><h3>Riverside Tower</h3></div>
  <div data-card-body><p>12 open tasks</p></div>
  <div data-card-footer><button type="button">Open</button></div>
</sb-card>
```

A card with a region has no padding of its own, so put its text in a region too. In `card()`, `media`,
`header` and `footer` are options, and the children are the body.

## Framework
