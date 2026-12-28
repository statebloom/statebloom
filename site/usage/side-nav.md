The links of an application. You write the list. The element styles it and marks the current page. Put it in a
`<nav>` with a name:

```html
<nav aria-label="Main">
  <sb-side-nav>
    <ul>
      <li><a href="/" aria-current="page">Home</a></li>
      <li>
        <details>
          <summary>Reports</summary>
          <ul>
            <li><a href="/reports/sales">Sales</a></li>
            <li><a href="/reports/costs">Costs</a></li>
          </ul>
        </details>
      </li>
    </ul>
  </sb-side-nav>
</nav>
```

```ts
import { defineSideNav } from '@statebloom/ui/side-nav';

defineSideNav(); // registers <sb-side-nav>
```

**Your application sets `aria-current="page"`.** The element marks that link with a bar, a background and
heavier text, and opens the groups around it. When the attribute moves to another link, the mark follows. The
element never closes a group, and it does not open one again that the user closed until the current page
changes.

With plain pages, the server writes the attribute into each page. Write `open` on the group around that link
too, and it is open without scripts. With `@statebloom/router`, set the attribute after each navigation:

```ts
const nav = document.querySelector('nav')!;

function markCurrentPage(): void {
  const { pathname } = navigator.getLocation();
  for (const link of nav.querySelectorAll('a')) {
    if (link.pathname === pathname) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

markCurrentPage();
navigator.subscribe(markCurrentPage);
```

`navigator` is the router's, such as `createHistoryNavigator()`. To style the marked link yourself, use
`a[data-current]`.

## Framework
