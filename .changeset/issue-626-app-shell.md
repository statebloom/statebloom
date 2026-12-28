---
'@statebloom/ui': minor
'@statebloom/view': minor
---

New: `<sb-app-shell>` and `<sb-side-nav>`, the frame of an application. The shell lays out the `<header>`,
`<nav>` and `<main>` you write. Where it is less than 48rem wide, a button opens the same `<nav>` as a panel.
The side navigation styles your list of links, with groups as `<details>`.

```html
<sb-app-shell>
  <header>Acme</header>
  <nav aria-label="Main">
    <sb-side-nav>
      <ul>
        <li><a href="/" aria-current="page">Home</a></li>
      </ul>
    </sb-side-nav>
  </nav>
  <main id="main" tabindex="-1">…</main>
</sb-app-shell>
```

Your application sets `aria-current="page"`, in each page or after each navigation of its router. The side
navigation marks that link and opens the groups around it.

A translation of the message catalog needs the new group `appShell`.

`elementFactory()` of `@statebloom/view/element` renders what follows the options inside the tag, for an
element declared with `children: 'content'`.
