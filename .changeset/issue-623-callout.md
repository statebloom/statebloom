---
'@statebloom/ui': minor
'@statebloom/view': minor
---

New: `<sb-callout>` and `callout()`, a message that stays in the page. It has a `tone` with an icon and a
hidden word, a title, a description, buttons in `action`, and a close button with `dismissible`.

```html
<sb-callout tone="warning" heading="Your trial ends in 3 days" dismissible></sb-callout>
```

It is silent unless you set `announce`. Closing fires a cancelable `dismiss`, hides the element and moves
the focus only when it was inside. There is no `alert()`. For a failed load with Retry, keep
`errorState({ layout: 'banner' })`.

A translation of the message catalog needs the new group `callout`.

`@statebloom/view/overlays` also exports `tabOrder` and `focusTransiently`.
