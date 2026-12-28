The frame of an application. You write the `<header>`, the `<nav>` and the `<main>`, and they stay yours:

```html
<a href="#main">Skip to content</a>
<sb-app-shell>
  <header>Acme</header>
  <nav aria-label="Main">
    <sb-side-nav>
      <ul>
        <li><a href="/" aria-current="page">Home</a></li>
        <li><a href="/reports">Reports</a></li>
      </ul>
    </sb-side-nav>
  </nav>
  <main id="main" tabindex="-1">
    <h1>Home</h1>
  </main>
</sb-app-shell>
```

```ts
import { defineAppShell } from '@statebloom/ui/app-shell';
import { defineSideNav } from '@statebloom/ui/side-nav';

defineAppShell(); // registers <sb-app-shell>
defineSideNav(); // registers <sb-side-nav>
```

**The parts are direct children.** The `<nav>` is the first column, and the element after it, your `<main>`, is
the second. Every other child takes a full row. The `<header>` is optional. In a lit template, `skipLink()`
from `@statebloom/view` writes the skip link.

**A shell less than 48rem wide has no column.** It shows a menu button in the header, and the same `<nav>`
becomes a panel that the button opens. Larger text counts too, because the width is in `rem`. The panel closes
on Escape, on a press outside, on a followed link and when Tab leaves it. If the column becomes a panel while
the focus is in it, the focus goes to the button.

It works the same with full page loads and with a router. Your application sets `aria-current`, as
[Side navigation](/components/side-nav/) shows. A router that handles clicks has to hear those in the `<nav>`,
so listen on `document` and not on `<main>`.

**Before scripts run, the page reads from top to bottom** with all its links. Link
`@statebloom/ui/pre-upgrade.css` and a wide page has its column from the first paint. On a narrow one the links
show above the page until the shell is defined.

Two limits. The shell adds `popover` to the `<nav>` while it is narrow, so do not use that attribute there
yourself. The menu button scrolls away with the page, so do not make the `<header>` sticky.

The button's text for screen readers is `appShell.menu` in the message catalog.

## Framework
