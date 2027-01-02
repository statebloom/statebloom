```html
<sb-breadcrumb></sb-breadcrumb>
```

The entries are a list, so they are a property. The element shows nothing until it has them.

To have the links without scripts, write the list inside the tag and mark the current page with
`aria-current="page"`. The element styles your list, and `items` has no effect. With a `<nav>` of your
own inside the tag, that is the landmark; without one, the tag is. A client-side router listens for the
`click` of your links, because `item-activate` does not fire.

```html
<sb-breadcrumb>
  <nav aria-label="Breadcrumb">
    <ol>
      <li><a href="/">Home</a></li>
      <li aria-current="page">Riverside Tower</li>
    </ol>
  </nav>
</sb-breadcrumb>
```

```ts
import { defineBreadcrumb } from '@statebloom/ui/breadcrumb';

defineBreadcrumb(); // registers <sb-breadcrumb>

const trail = document.querySelector('sb-breadcrumb')!;
trail.items = [{ href: '/', label: 'Home' }, { href: '/riverside', label: 'Riverside Tower' }];
trail.addEventListener('item-activate', (event) => {
  event.preventDefault(); // stops the link, for a client-side router
  navigate(event.detail.item.href);
});
```

## Framework
