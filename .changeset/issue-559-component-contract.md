---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** no element of `@statebloom/ui` or `@statebloom/view` has a `configuration` property, and
every `…Configuration` type is gone (#559, #562, #563, #629). Each option is a property of its own, and
an attribute when it is text, a number, a boolean or a choice, so the elements work from HTML. Each
element with options has a typed function for lit templates. Migration: replace
`element.configuration = { … }` with attributes in HTML or `Object.assign(element, { … })`, or call the
function. Replace a callback in the object with a listener for the element's event. The entries for the
form elements, the other elements and `@statebloom/view` list the names that changed.

**Breaking:** elements render after the current task when an option is written, so await
`updateComplete` before you read the DOM.

The button and the form controls that have a native counterpart also take your own control: write it
inside the tag, and the element styles it and leaves it in place
(`<sb-button tone="info"><button>Save</button></sb-button>`). `defer-hydration` on the tag keeps an
element inactive while a server-rendered page hydrates.

The new entry `@statebloom/view/element` has `declareElement()`, `declaredElement()` and
`elementFactory()`, to declare elements of your own the same way. The element manifests and web-types
list the attributes with their types, defaults and descriptions.

For `<sb-button>` and `<sb-switch>`: **Breaking:** `content` of a button is now a `<button>` you write
inside the tag, or `label` for text, and `class` is `root-class`. Migration: listen for `click` on the
button, and for `input` and `change` on the switch.

**Breaking:** `button()` takes its handlers as `onClick`, `onDblclick` and so on, and no longer as
`on: { click }`. Migration: `button({ on: { click: save } }, 'Save')` becomes
`button({ onClick: save }, 'Save')`. An icon-only button is named with `label` in place of `ariaLabel`.

**Breaking:** `checked` on `<sb-switch>` is the state now, and the `checked` attribute sets
`defaultChecked`, which a form reset restores. Migration: bind `defaultChecked` for a starting state and
`checked` to drive the switch. The element no longer has `isDirty`, `readOnly` and
`:state(dirty|loading|readonly)`.

A button with `loading` keeps its width. Before, it grew by 8px.
