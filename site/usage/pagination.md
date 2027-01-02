```html
<sb-pagination page="1" page-count="8"></sb-pagination>
```

Written this way, nothing shows before scripts load.

To have the pages without scripts, write a list of links inside the tag. Each one opens in a new tab like any link.
The element styles your links where they are and adds none of its own:

```html
<sb-pagination>
  <nav aria-label="Results pages">
    <ul>
      <li><a rel="prev" href="/results?page=1">Previous</a></li>
      <li><a href="/results?page=1">1</a></li>
      <li><a href="/results?page=2" aria-current="page">2</a></li>
      <li><a href="/results?page=3">3</a></li>
      <li><a rel="next" href="/results?page=3">Next</a></li>
    </ul>
  </nav>
</sb-pagination>
```

Mark the current page with `aria-current="page"`, and Previous and Next with `rel`. On the first page leave out
the `href` of Previous, or the link, and do the same with Next on the last. For a gap between pages write
`<li aria-hidden="true">…</li>`. The server, or your router, writes the links of the page it shows, so the
attributes on the tag have no effect and `page-change` does not fire.

```ts
import { definePagination } from '@statebloom/ui/pagination';

definePagination(); // registers <sb-pagination>

document.querySelector('sb-pagination')!.addEventListener('page-change', (event) => show(event.detail.page));
```

In the first form the element goes to the page the user chose before it fires `page-change`, and announces it politely,
as in "Page 3 of 8". Set `silent` when your application announces the change itself.

## Framework
