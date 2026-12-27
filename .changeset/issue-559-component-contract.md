---
'@statebloom/view': minor
'@statebloom/ui': minor
---

`<sb-button>` and `<sb-switch>` work from HTML alone (#559). Write the native control inside the tag, and
the element styles it and leaves it in place:
`<sb-button tone="info"><button>Save</button></sb-button>`. Or write attributes, and the element renders
the control: `<sb-switch name="alerts" label="Alerts"></sb-switch>`. Every option is an attribute and a
property. Several property writes in one task cause one render. `defer-hydration` on the tag keeps an
element inactive while a server-rendered page hydrates. `switchControl()` is the typed function for
`<sb-switch>` in lit templates.

The new entry `@statebloom/view/element` has what the two are made with: `declareElement()`,
`declaredElement()` and `elementFactory()`. The element manifests and web-types now list the attributes
of both elements with their types, defaults and descriptions.

**Breaking:** `<sb-button>` and `<sb-switch>` have no `configuration` property, and `ButtonConfiguration`
and `SwitchConfiguration` are gone. Migration: set each option as an attribute or a property.
`content` of a button is now a `<button>` you write inside the tag, or `label` for text. `class` is
`root-class`. A callback is now a listener for `click` on the button, or for `input` and `change` on the
switch.

**Breaking:** `button()` takes its handlers as `onClick`, `onDblclick` and so on, and no longer as
`on: { click }`. Migration: `button({ on: { click: save } }, 'Save')` becomes
`button({ onClick: save }, 'Save')`. An icon-only button is named with `label` in place of `ariaLabel`.

**Breaking:** `checked` on `<sb-switch>` is the state now, and the `checked` attribute sets
`defaultChecked`, which a form reset restores. Migration: bind `defaultChecked` for a starting state and
`checked` to drive the switch. The element no longer has `isDirty`, `readOnly` and
`:state(dirty|loading|readonly)`.

A button with `loading` keeps its width. Before, it grew by 8px.
