---
'@statebloom/view': minor
---

`defineView` can render into a shadow root (#572). `shadow: shadowRoot({ styles })`, with `shadowRoot` from
the new entry `@statebloom/view/shadow`, leaves the children where the page put them and shows them in named
slots. React, Vue, Svelte and other hosts can then add, move and remove children at any time. The styles are
adopted stylesheets, so a page with `style-src 'self'` allows them. With `formAssociated` such an element
submits, validates and is named by an outside `<label>`. The light DOM stays the default, and a view without
the option does not load the code.

A development build now reports a host that changes the children of a light DOM view after the view has
moved them into its template (SB313). The warning can appear for code that was silent: a framework that
renders a changing list between the tags of such an element. Give the component the `shadow` option, or take
the content that changes as a property.

A click that starts inside the shadow root of a form control is no longer taken for a click on its label.
