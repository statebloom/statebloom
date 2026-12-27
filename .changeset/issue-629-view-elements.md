---
'@statebloom/view': minor
'@statebloom/ui': patch
---

`<sb-combobox>` and `<sb-command>` work from HTML, as the elements of `@statebloom/ui` do (#629). Each option is
an attribute and a property, and lists are properties:
`<sb-combobox label="City" name="city" required></sb-combobox>` with `options`, and
`<sb-command label="Commands"></sb-command>` with `items`. `combobox()` and `command()` are the typed
functions for lit templates. The combobox also takes `labelledby`, `describedby` and `autofocus`, and an
outside `<label for>` names it and focuses it.

**Breaking:** the elements have no `configuration` property, and `ComboboxConfiguration` and
`CommandConfiguration` are gone. Migration: set each option as an attribute or a property.
`noMatchLabel` is `empty-label`, and `class` is `root-class`. `onChange` of the combobox is the event
`change`, which does not fire when the same option is chosen again. `idPrefix` is gone from the element.

**Breaking:** a `value` written on the combobox no longer becomes what a form reset restores, and it closes
an open list. Migration: bind `defaultValue`, or write the `value` attribute, for a starting value.

**Breaking:** a command entry has no `run`. Migration: listen for `item-activate` and look at
`event.detail.item`. `onQueryChange` is the event `query-change`, with the detail `{ query }`.

**Breaking:** `command(host, options)` is `mountCommand(host, options)`. It takes `onItemActivate`, and
`onQueryChange` receives `{ query }`.

**Breaking:** `<sb-select-trigger>` leaves the text you wrote in it as it is and shows the selected label from
a small open shadow root. Its `textContent` is therefore the placeholder also after a choice. Migration: read
`value` of the `<sb-select>`, and in a test query the trigger by its role and name. A framework can now
change the text and the icon in the trigger at any time.

**Breaking:** `reportInput()`, `reportChange()` and `reportChoice()` take no callback, and an element made with
`formControl()` has no `configuredControl()`, `submitName()` and `hostWroteName()`. Migration: call your
callback after the function, and declare `name`, `required` and `disabled` as options.
