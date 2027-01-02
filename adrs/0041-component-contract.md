# ADR-0041: One component contract for HTML, frameworks and TypeScript

- Status: Accepted
- Date: 2026-12-26
- Amended: 2027-01-01 (#1179: §4 says which elements take a form in native HTML)
- Scope: the public interface of every element published by `@statebloom/ui`, and of `sb-combobox`,
  `sb-command`, `sb-dialog`, `sb-reorder-list`, `sb-table` and `sb-virtual-list` in `@statebloom/view`: attributes,
  properties, events, children, factories and manifest.
- Related: ADR-0010 (compound parts; its §5 is amended by this record), ADR-0017 (who owns which DOM;
  this record adds a profile), ADR-0040 (breaking changes before the first publish need no alias), the
  [runtime authoring contract](../guides/runtime-authoring-contract.md) §2 (callbacks and
  events), issue #543 (the work that carries this out).

> **One-line rule.** A published element is set up through attributes and properties of its own,
> reports through DOM events, and leaves its children to whoever wrote them. One declaration per
> component produces all of it.

## Context

Every element in scope takes its options through one JavaScript object, the `configuration` property.
ADR-0010 §5 chose it for single primitives, and `packages/ui/DESIGN.md` explains it for framework
hosts. Neither considered these results:

- HTML cannot set an object, so `<sb-input name="email" label="Email" required>` renders nothing.
- Switch, checkbox, slider and tabs send no event a `<form>` can hear.
- `lit-analyzer` rejects valid `configuration` objects on several elements and accepts a misspelled key
  on `sb-input`.
- The same idea has several names: `onInput` or `onChange`; `value`, `checked` or `selected`; and
  `on.click`, `onSelect`, `onActivate` or `onClick` for an action.

Nothing is published, so ADR-0040 lets the interface change outright.

### What frameworks do to an element's children

The children rule in §4 rests on a probe run on 2026-12-26 with React 19.3.1 and Vue 3.5.47 in
Chromium, Firefox and WebKit. All three engines gave the same results. The elements were small test
elements written for the probe.

| Element                                                 | React changes the label text         | React removes one child                     | Vue, both cases |
| ------------------------------------------------------- | ------------------------------------ | ------------------------------------------- | --------------- |
| Moves its children into a button it renders             | The button disappears, with no error | `NotFoundError`; React unmounts the subtree | Works           |
| Leaves the children, among them the author's `<button>` | Works                                | Works                                       | Works           |
| Shows the children through a shadow DOM slot            | Works                                | Works                                       | Works           |

A second probe covered an author's `<input>` inside a form-associated element that adds a class, an
`aria-describedby` id and a message of its own:

- When React rewrote `className` and `aria-describedby`, a `MutationObserver` put the element's class
  and id back beside the new values. Between the two there is a moment without them.
- The input survived added and removed siblings, and a replaced input was set up again.
- The form submitted the value once. `form.elements` listed both the element and the input.
- A child that React added later landed after the element's own message.

A third covered an element that renders its own `<input>`: a click on a `<label for>` that names the
element did not focus that input until the element handled the click itself.

Two adversarial reviews of this record on 2026-12-26 added these results, on test elements:

- Svelte 5.60.2, Solid 1.9.20, Preact 11.3.0 and Vue replaced an authored control and added siblings
  without error (Chromium only). In Vue and Preact the element's message ended up before the author's
  new nodes.
- When an element upgraded before React hydrated, React replaced the subtree in both forms of §4. With
  the element inactive until its own component had hydrated, there was no error, also with two roots
  (three engines).
- `defaultValue` as an element property survived a render in React and Vue and was restored by a form
  reset (three engines). React refused an edit on an authored `<input value>` (three engines).

Not measured: Angular, autofill, state restored by the back button, and speech from a real screen
reader. #560 and #570 cover the first three; #607 covers the last on phones.

## Decision

### 1. One declaration per component

Each component has one exported TypeScript object that lists its options, events and form behavior.
Everything public is derived from it: the element's accessors and `observedAttributes`, the option
types, the factory, `HTMLElementTagNameMap`, `custom-elements.json` and `web-types.json`.

An option that is an attribute is written as a `defineView` `props` entry, and an option that is only a
property as a `properties` entry, so a `defineView` author and a catalog author learn one vocabulary and
one body of code parses attributes and replays properties assigned before the upgrade. `defineView`
cannot express every row below today. #559 adds:

- a string, number or choice with no default (`maxlength`, `count`), whose attribute is otherwise
  ignored;
- a text option whose property also accepts rich content (`heading`, `description`, `message`). The
  same name in both `props` and `properties` throws SB305;
- names that `HTMLElement` already has with the same meaning (`inputMode`, `enterKeyHint`);
- an invalid attribute that gives the default and a diagnostic, where `defineView` throws in
  development;
- which options are required, which one is the form value, which native control may be authored inside
  (§4), and the default attributes of a pair (§3).

The element classes stay classes. This decision does not require rebuilding them on `defineView`. The
manifest is generated by reading the declaration: an option, event or attribute missing from it does
not exist. Names of the types and the helper are left to #559.

JSX has a list of tags of its own, so the same scan writes it: `@statebloom/{ui,view}/jsx/react`, `jsx/preact`
and `jsx/solid` (#659). They are declaration files an application imports for types only, with optional peers,
and `check:generated` holds them to the declarations. They type the default `sb-` tags; each exports the
interface of its tags for another prefix.

### 2. Which options are attributes

- **Strings, numbers, booleans and fixed choices are attributes and properties.** Names that HTML
  already has keep HTML's spelling in both forms (`maxlength` and `maxLength`, `readonly` and
  `readOnly`). Others are kebab-case and camelCase (`error-message` and `errorMessage`); `labelledby`
  and `describedby` are one word in both.
- **Arrays, objects, DOM nodes and functions are properties only,** and so are templates, except that a
  text option may accept one through its property. No attribute accepts JSON.
- **A boolean is false by default,** because an attribute can only add. An option that is on by default
  is renamed for its opposite: `dismissable` becomes `persistent`, and `online` becomes `offline`.
- **An invalid attribute value gives the default** and a coded diagnostic in development. An empty number
  (`min=""`) counts as absent, as in HTML, and gives the default without a diagnostic.
- **An element with a required option missing renders nothing,** and development reports the missing
  names after the pending render, so a host may set properties one at a time. This applies to the
  attribute form (§4). A missing accessible name is reported (#566) and never stops a form field from
  rendering, because an outside `<label for>` can supply it. For the other elements a bold `label`,
  `caption` or `heading` below is required like any option. `defaultValue` satisfies a required `value`.
- **A heading level with no safe default is required of a factory and defaulted on its element.**
  `emptyState()` does not type-check without `headingLevel`, since only the caller knows the page's
  outline (#1020). `<sb-empty-state>` without `heading-level` renders an `<h3>`: markup is not
  type-checked, and rendering nothing would lose the message for a skipped level.
- **Only attributes that HTML itself reflects are reflected:** `name`, `disabled`, `required`,
  `readonly`, `open` and similar. Other state stays in `:state()` (ADR-0008).
- **The two rules above, on invalid values and reflection, hold for every element either package
  publishes,** the compound elements outside the rest of this record included. A property that an
  attribute also sets reads what was written last.
- **No option reuses a member of `HTMLElement` for something else.** `title` becomes `heading`, since a
  `title` attribute is a tooltip. `role` and `ariaLabel` are not options, and `content` becomes `body`
  because `defineView` reserves it.
- **Names for assistive technology** come from `label`, with `hide-label` to hide it visually, or from
  `labelledby`. `describedby` adds a description. The element applies them to the control inside it;
  its own tag often has no role to carry a name.
- **`class` belongs to the author** and styles the tag. Where the element renders its own root inside a
  tag without a box, `root-class` styles that root. `test-id` sets its `data-testid`. Other names of
  inner parts, such as `tab-class`, follow the same pattern.
- **`id` stays on the tag.** The separate `id` and `idPrefix` options are removed.
- **Focus is passed on.** `focus()`, `autofocus` and a click on a `<label for>` that names the element
  reach the control inside, and that label's text names it.
- **Built-in text** comes from the message catalog, and every element that has some takes a `messages`
  property that overrides it for one instance. The catalog (#567) comes before the elements move, so no
  string loses its override in between.

### 3. Values and writes

- `value` is the current value of a control and `checked` the state of a checkbox or switch. `sb-tabs`
  uses `value` in place of `selected`.
- `defaultValue` and `defaultChecked` are what a form reset restores and what the control shows until
  something changes it. The `value` and `checked` **attributes** set these defaults, as on `<input>`.
- A file field has `files` in place of `value`: an array of `File` objects. It has no attribute and no
  default, so a form reset empties it. Writing it replaces the files of the native input inside, whoever
  wrote that input.
- A number field has a number or `null` as its `value`, and `null` is what an empty field holds. While the
  text in it is not a number, `value` is `null` too, `validity.badInput` is true and the text stays. It
  submits the number as plain text, `1234.5` in every locale.
- Writing the `value` or `checked` **property** always replaces what is shown, typing included. It does
  not change the default.
- So a host has two correct bindings. To give a field its starting value, bind `defaultValue`: it
  survives renders and reset restores it (probed in React and Vue). To drive a field, bind `value`.
  React skips a write whose value has not changed, so it cannot reject an edit through `value` on a
  custom element. A React field that must reject edits uses the authored `<input>` (§4), which React
  controls like any other. This replaces `controlled` and `configurationIdentity()`.
- Other options that the user can change on the element (`selection`, `sort`, `open`) work the same way:
  a write always applies, and reading gives the current state. A host that keeps such state updates it
  from the event. Today a repeated `configuration` had to be compared with the previous one so that an
  unrelated render did not undo the user's choice; React and lit already skip a property that did not
  change.
- Reading an option right after writing it gives the new value. The form value, the validity, and the
  value and constraints of a native control the element rendered change in the same call, so
  `form.checkValidity()` and `new FormData(form)` are right at once. The rest of the rendering is
  collected: several writes in one task cause one render, in a microtask. The first render on connect
  is synchronous. `updateComplete` resolves after the pending render, and `focus()` does the pending
  render first.
- A constraint applies when a value is read, so the order of writes does not matter and what is read is
  what is submitted. The slider moves a value into its range, as `<input type="range">` does. The date
  picker keeps a date outside `min` and `max` and reports it through `validity`, as a native date field
  does.
- A range control has a pair as its value. Its default attributes are `value-lower` and `value-upper`
  on the slider and `value-start` and `value-end` on the date picker, the suffixes of their form
  entries. A value that does not fit `mode` when it is read gives the default.

### 4. Children stay the author's

An element never moves, replaces or removes a node it did not create, and never changes the author's
text. A control accepts one of two forms.

**The author writes the native control.** The element styles it and adds what is missing around it:

```html
<sb-button tone="info"><button type="button">Save</button></sb-button>

<sb-input hint="We never share it">
  <label>Email <input name="email" type="email" required /></label>
</sb-input>
```

- The native control owns its value, name, type, validity, events and submission. The element submits
  nothing itself. Its `value`, `checked`, `validity` and similar members read and write the control and
  keep the types of the attribute form: a slider's `value` is a number. An authored `<button>` without a
  `type` submits its form, as in HTML, while the attribute form defaults to `type="button"`.
- Options that belong to the native control (`name`, `value`, `type`, `required`, `disabled`,
  `placeholder`) are written on it. Writing one on the tag as well is reported in development.
- The element may add to the control, and to the `<label>` around it:

  | Element                                                                | Additions                                                                      |
  | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
  | All seven                                                              | classes; ids in `aria-describedby`; `data-*` state hooks of ADR-0008           |
  | `sb-input`, `sb-textarea`, `sb-checkbox`, `sb-switch`, `sb-file-input` | `aria-invalid`, `data-invalid`                                                 |
  | `sb-switch`                                                            | `role="switch"`; without it the control is announced as a checkbox             |
  | `sb-button`                                                            | `aria-busy` and `aria-disabled` while `loading`, when it also stops activation |
  | `sb-slider`                                                            | `aria-valuetext`, from `valueText`                                             |
  | `sb-file-input`                                                        | `aria-labelledby`, for an input that only the `<label>` around it names        |

- Each element with a label, that is all seven but `sb-button`, also styles a `<label for>` that stands
  beside the control in the tag like one around it: size, weight and colour. It needs nothing written on
  the author's elements (#1034, #1042). The rules come from classes on the tag and have no specificity, so
  a class of the author's wins.
- `class` and `aria-describedby` are lists: the element adds its entries beside the author's. For any
  other attribute in the table the author's value wins, also when it is written later, and
  `data-invalid` follows the `aria-invalid` that results. A `role` other than `switch` on a switch is
  reported in development.
- `sb-file-input` also changes the files of the control when the user drops files or removes one. The
  browser fires no event for that, so the element fires `input` and `change` from the control, and a
  listener on it hears every change.
- The label an `sb-file-input` refers to in `aria-labelledby` gets an `id` if it has none. Without that
  reference VoiceOver with Safari does not say the name of a file field inside its label (#1034).
- It may append nodes of its own, such as the hint and the error, and keeps them after the author's
  children. It records what it added and removes only that. One `MutationObserver` per element restores
  its additions, and the position of its own nodes, when a host rewrites an attribute, adds children or
  replaces the control.
- `prefixAddon`, `suffixAddon` and the checkbox card layout need markup around the control, so only the
  attribute form has them.
- The control works before scripts load and when they fail.

**The author writes attributes.** The element renders the control:

```html
<sb-button tone="info" label="Save"></sb-button>
<sb-input label="Email" name="email" type="email" required></sb-input>
```

An element uses the first form whenever a native control of its kind is among its children, and the
second otherwise. While the document is loading it waits for its end tag before it decides, as
`defineView` does.

- `sb-card` and `sb-badge` have no control. Their children are their content, as today. A child of
  `sb-card` with `data-card-media`, `data-card-header`, `data-card-body` or `data-card-footer` is a region,
  which the card styles where it is.
- `sb-app-shell` and `sb-side-nav` have no control either. The shell lays out its own children: an optional
  `<header>`, the `<nav>`, and the element after it, which is the page's `<main>`. When it is narrow, it adds
  `popover` to that `<nav>`, and an `id` if there is none. It takes `popover` off again when it is wide. The
  side navigation marks the author's link that has `aria-current="page"` with `data-current` and opens the
  `<details>` around it.
- The shell puts one node of its own before the author's `<header>`, or before the `<nav>` without one. It is
  the one element, beside `sb-reorder-list`, that does not keep its nodes after the author's children: the node holds the button that
  opens the navigation, and Tab reaches things in the order of the document. The node goes back to its
  place when a host adds or replaces children.
- `sb-reorder-list` has no control either. Its child is the author's `<ul>` or `<ol>`, and it puts one button, the
  handle, at the start of each item that has `data-reorder-list-item`, or at the end where the main pointer is coarse.
  Its place in the document is the one on the screen, and it changes sides when the pointer does. Where the author wrote buttons with
  `data-reorder-list-handle`, it adds classes, a name and the ARIA attributes of a menu button to those and puts
  in none of its own. The author writes those with `hidden`, which the element takes off, so that no button shows
  that does nothing while the element is not defined. It never moves an item: it reports the move, and the host shows the new order (#1160).
- An element that renders regions (callout, item, empty state, error state) takes text through attributes and
  rich content through properties.
- Children that an element cannot use are left in place and reported by a coded diagnostic in
  development. `<sb-button>Save</sb-button>` is the common case, and its message gives both correct
  forms. In production that text stays visible and is not a button.
- A button whose content is an icon, or an icon and text, uses the authored form or the factory.

The one-time code, range slider, date picker, number field, combobox and checkbox group take the second
form only. The code field draws its boxes over an input in one positioned wrapper, and the others have no
single native control that holds the same value. An authored date input, for example, submits an ISO date,
and turning it into a text field would change what the author wrote. The number field shows and reads the
locale's writing. An `<input type="number">` cannot show it, and in Chromium and WebKit it turns a typed
`1,5` into 15 without an error. An `<input type="text">` would submit `1.234,5` in place of the number.

#### Which elements take a form in native HTML

Decided on #1179 (owner, 2027-01-01), for every element either package publishes, the compound elements
included.

> An element takes a form written in native HTML when native HTML can hold the same content or value, and
> the element can decorate that HTML without replacing it. Otherwise the documentation gives a
> `<noscript>` fallback outside the tag, or says that there is none.

A fallback cannot be written inside the tag, because the element keeps its children and they would show
twice.

| Element                                                                | Native HTML                                                | Decision                                     |
| ---------------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------- |
| `sb-select`                                                            | `<select>`, which stays a native select without our popup  | Form, #1180                                  |
| `sb-radio-group`                                                       | Radios                                                     | Form, #1180                                  |
| `sb-callout`, `sb-empty-state`, `sb-error-state`, `sb-item`            | Headings, text and links                                   | Form, #1181                                  |
| `sb-toggle-group`, `sb-toggle`                                         | Checkboxes or radios                                       | Form, #1194                                  |
| `sb-breadcrumb`                                                        | A list of links                                            | Form, #1195                                  |
| `sb-pagination`                                                        | Links                                                      | Form, #1196                                  |
| `sb-avatar`                                                            | `<img alt>`                                                | Form, #1197                                  |
| `sb-checkbox-group`                                                    | `sb-checkbox` elements with their inputs in a `<fieldset>` | Covered by `sb-checkbox`; no form of its own |
| `sb-number-input`, `sb-otp-input`, `sb-date-picker`, range `sb-slider` | None holds the same value (below)                          | Fallback, #1182                              |
| `sb-combobox`                                                          | `<datalist>` takes any text, so not the same value         | Fallback, #1182                              |
| `sb-table`, `sb-virtual-list`, `sb-data-list`, `sb-declarative-form`   | Their content comes from script                            | Fallback, #1182                              |
| `sb-dialog`, `openDialog()`, `openDrawer()`                            | `<dialog>` would replace the element's own                 | Fallback, #1182                              |
| `sb-progress`                                                          | `<progress>` would replace the element's bar               | Fallback, #1182                              |

**`<select>` and radios.** They own the value, keys, validity and submission, and the element submits
nothing. `sb-select` takes a `<select>` that is its child, in a `<label>` or not, and reads and writes it.
`sb-radio-group` takes radios anywhere inside, and an `<sb-radio>` around one has no role or tab stop: it
only shows `:state(checked)` and `:state(disabled)`. An option of the control that is written on the tag is
reported in development.

**Checkboxes and radios in `sb-toggle`** follow the same rule (#1194), in an `sb-toggle-group` or alone. The
`<sb-toggle>` around one has no role or tab stop and only shows `:state(on)` and `:state(disabled)`. The type of
the controls decides whether several can be chosen, and the default role of the group is `group` around
checkboxes and `radiogroup` around radios. The group gets no form members: `name`, `required` and validity stay
on the controls. A checkbox or radio beside the toggles is no part of the group.

**Callout, empty state, error state and item** take their lines as children, each marked with the
name of the option it stands for: `data-<element>-heading` or `-message`, and `-description`, `-icon`,
`-media`, `-action` or `-actions`. The heading or message decides the form. The tag is then the box, the
element styles those children and leaves them where they are, and the text options and the properties for
content have no effect. A callout adds its icon and spoken word before the children, where the shell also
puts a node, and its close button after them. An action is the author's link or button, so
`action-activate` does not fire.

**Breadcrumb** takes the author's `<ol>` or `<ul>` of links (#1195). The tag is then the box and styles the
list, and it is the navigation landmark unless the author wrote a `<nav>` inside it. The links are the
author's, so `items` has no effect and `item-activate` does not fire.

**Avatar** takes the author's `<img>` (#1197), and `alt` and `src` are then the image's own. An image that
fails to load stays in the tag, hidden: the element draws the initials or the icon after it and takes the
image's `alt` as its own name.

**Pagination** takes a list of links, in the author's `<nav>`. The browser or the router follows them, so the
element renders nothing, its options have no effect and `page-change` does not fire. It styles the links from
the tag and writes only `data-current`, on the one that has `aria-current="page"`, and it follows a host that
moves that attribute. `rel="prev"` and `rel="next"` tell Previous and Next from the pages, and a link without
`href` shows as unavailable. A narrow list wraps, since the element hides none of the author's links.

The seven controls above have the form already.

**With a framework that hydrates server markup, write `defer-hydration` on the tag** and remove it
once that part of the page has hydrated. While the attribute is there the element does nothing, and an
authored control works as plain HTML. In React, a component renders
`<sb-input defer-hydration={!hydrated}>` and sets `hydrated` in an effect. Without it, an element that
upgrades first adds nodes React does not expect: in all three engines React then replaced the subtree,
and text typed into an authored input was lost. With it, the same input stayed and kept the text, also
in a second root that hydrated later. Registering elements late is no substitute, because registration
upgrades every tag in the document at once. The attribute form shows nothing until then, so
server-rendered fields should use the authored form. The name comes from a proposal of the web components community group, which
is not a standard.

This is a fifth profile beside the four in ADR-0017. Its `MutationObserver` keeps the element's own
additions in place; it does not make a captured copy of the children follow the originals.

### 5. Events report, factories take callbacks

- A value control fires `input` while the value changes and `change` when it is committed, from the
  tag, bubbling, after the value, form value and validity are updated. Where the platform fires only one
  step (checkbox, switch, select), both fire together. A control the author wrote fires its own native
  events and the element adds none.
- The `input` and `change` events of a control that the element rendered are stopped. The element fires
  its own when its value has changed, so a listener hears each change once and `event.target.value` is the element's value.
  Typing that only filters a combobox or a command list, or leaves an unfinished date, fires no `input`.
  A number field also fires `input` when its text stops or starts being a number, since its validity changes.
  The new `input` event is an `InputEvent` with the original `data`, `inputType` and `isComposing`; it
  cannot be `isTrusted`. No other event is touched: `beforeinput`, composition, keyboard and focus
  events reach the host from the inner control as the browser sends them.
- Other events are `CustomEvent`s in kebab-case, named for what changed or what the user acted on, with
  a typed `detail` object: `page-change`, `row-activate`, `dialog-close`. The hyphen keeps them clear
  of native names. The one exception is `dismiss` of `sb-callout`: no element of the platform fires it, and
  cancelling it keeps the callout.
- **A container fires no `input` or `change`** (#1027). A container is an element that holds or switches
  content and submits no value: accordion, resizable and tabs. Its state is a view of the page. It reports with
  one `CustomEvent` as above, named for what changed: `open-change`, `size-change`, `tab-change`. With the
  native names, a listener on an accordion also heard every field inside it, and a form around it took an
  opened section for an edit. `sb-tabs` holds only its tabs, but it sits in forms too, and it follows the
  same rule. `size-change` has `dragging` in its `detail`, so one event serves both the steps of a drag and
  its end. These events bubble like every other, so a listener on a container that has another of its kind
  inside compares `event.target`; a factory's callback does that itself.
- Writing from code fires nothing.
- **Published elements have no `on…` properties.** Frameworks turn such a property into a listener and
  drop it (ADR-0017). A function whose result the element needs is a property named for what it does:
  `parse`, `filter`, `pageLabel`, `beforeClose`.
- Data entries hold no notification callbacks either. The event's `detail` names the entry.
  `item-activate` on a breadcrumb fires only for a plain primary click or Enter, so a new tab still
  opens with a modifier key. Cancelling it stops the link.

Every component also has a typed factory for lit templates, named after the tag: `input()`,
`datePicker()`, `dataList()`. `switch` is a reserved word, so that one is `switchControl()`.

- It takes one options object: the properties above, with `rootClass` spelled `class`, and a callback for
  each event, named `on` plus the event name: `onInput`, `onPageChange`. `sparkline(data, color,
  options)` takes one object too.
- The callback of `input` and `change` receives `(value, event)`, where a checkbox and a switch pass
  `checked`. Any other receives `(detail, event)`; from a factory that returns bare markup, `event` is
  the native event behind it. `button()` takes its native handlers directly, as `onClick`, `onFocus` and
  so on, each with `(event)`.
- `value` is applied on every render and so rejects an edit the host did not accept. `defaultValue` is
  the starting value. Passing neither leaves the control alone.
- Factories that return bare markup today (`button()`, `badge()`, `item()` and others) still do.
  Factories for stateful elements return the tag. They register it on first call with the configured
  prefix, or use the tag the class already has, since one class cannot have two. Importing a module
  still registers nothing.

### 6. `configuration` is removed

The property, the exported `…Configuration` types and the base classes that carry it
(`ConfigurationElement`, `TemplateElement`) go in the change that moves each element. No alias is
published. The `…Class()` functions stay. `@statebloom/view` elements move too, before the first
publish.

- **Functions that take an options object keep it:** `createTable` and `createVirtualList`, and
  `openDialog()` and `openDrawer()`, whose options are renamed as the table for `sb-dialog` says. No host
  framework stands between them and the caller.
- **`command(host, options)` becomes `mountCommand()`,** which frees `command()` for the factory. Its
  options gain `onItemActivate` beside `onQueryChange`, since it has no element to listen to.
- **`FormAssociatedElement` stays public** as the base for a form that edits a draft and commits it,
  with `isDirty`, `resetDraft()` and `hasCustomState()`. Its `configuration` setter becomes a protected
  method that a subclass calls from its own properties. Form members come from the mixin of #560. A
  single custom field uses `defineView` (#569) instead.
- **`sb-dialog` gets `open`.** Setting `configuration` is what opens it today. `open` is a reflected
  boolean. The dialog opens at the first render in which `open` is set, the required options are there
  and the element is connected. Clearing `open` from code closes the dialog at once, restores focus, and
  runs neither `beforeClose` nor an event. When the user closes it, `beforeClose` runs first and `open`
  stays true until it settles; then the element clears `open` and fires `dialog-close`. A `<form method="dialog">` closes the
  dialog before script can intervene, so there `beforeClose` does not run, as today. This replaces
  `dispose()`.
- **Methods stay:** `focusInput()` on the command list; `selectIndex()`, `beginEdit()` and
  `closePreview()` on the grids.

ADR-0010 §1 to §4 stand, and compound primitives already take attributes. One thing in them does not
follow this record yet: `sb-select-trigger` removes and overwrites the author's text (#629). Select, radio
group, toggle and toggle group fire `input` and `change` (#561); accordion and resizable are containers (§5).

### 7. A component name puts the head noun last

- A component name is an English noun phrase with the head noun last: `sb-number-input`, not
  `sb-input-number`.
- A part is its parent's tag, then the part: `sb-accordion-trigger`.
- A one-word name follows the spelling of HTML or ARIA: `sb-textarea`, `sb-combobox`, `sb-menubar`.
- A factory is its tag in camel case (§5). `switchControl()` is the exception.

The rule was read from the names the library already had. Of its 17 component names with more than one
word, 16 put the kind first and the head noun last: `app-shell`, `checkbox-group`, `context-menu`,
`data-list`, `date-picker`, `declarative-form`, `empty-state`, `error-state`, `file-input`,
`number-input`, `radio-group`, `reject-notice`, `side-nav`, `sync-status`, `toggle-group` and
`virtual-list`. The seventeenth, the one-time-code field, was `input-otp`; it is now `sb-otp-input`
(#711). Putting "input" first for the fields alone was rejected: it is a rule with an exception and no
clear edge.

`pnpm check:component-names` holds both manifests to it. The head nouns and part words it allows are in
`scripts/statebloom-guards/component-name-words.mjs`, each with its reason.

## The interface of each element

Every element also has `defer-hydration` (§4), `test-id`, `root-class` where it renders its own root, and `messages` where it
has built-in text. "Field attributes" are `label`, `hide-label`, `hint`, `error-message`, `invalid`,
`name`, `value`, `required`, `disabled`, `labelledby` and `describedby`; an element that lacks one says
so. A control with `value` or `checked` also has `defaultValue` or `defaultChecked`. Options in bold are
required.

A button that opens a menu or a dialog needs `aria-expanded`, `aria-controls` or `popovertarget`. On
`sb-button` these go on the authored `<button>`; the attribute form does not take them. The `button()`
factory keeps `attrs`, `id`, `form` and `title`, because the markup it returns is the button itself. Its
`label` names a button whose children are an icon. For the attribute form, `form` and `title` are the
tag's own attributes.

A declarative form can leave its buttons to the page (`hide-actions`), as a dialog does for its footer
(#672). `form-id` is the `id` of the `<form>` it renders, so that a button anywhere submits or resets it
through HTML's `form` attribute; `loading`, which is read-only, and `loading-change` tell such a button
that a commit is in flight. `openDialog()` gains nothing for it. A `openDialog({ form })` option was rejected:
it would serve dialogs only.

### `@statebloom/ui`

| Element               | Attributes                                                                                                                                                          | Properties only                                                                                           | Events                                          | Authored control                                 | Factory             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------ | ------------------- |
| `sb-app-shell`        |                                                                                                                                                                     |                                                                                                           |                                                 | (children are content)                           | `appShell()`        |
| `sb-avatar`           | `alt`, `src`, `initials`, `size`                                                                                                                                    |                                                                                                           |                                                 | `<img>`                                          | `avatar()`          |
| `sb-badge`            | `tone`, `label`                                                                                                                                                     |                                                                                                           |                                                 | (children are content)                           | `badge()`           |
| `sb-breadcrumb`       | `label`                                                                                                                                                             | **`items`**                                                                                               | `item-activate`                                 | `<ol>` or `<ul>` of links                        | `breadcrumb()`      |
| `sb-button`           | **`label`**, `variant`, `tone`, `size`, `type`, `name`, `value`, `disabled`, `loading`                                                                              |                                                                                                           | native `click`                                  | `<button>`, `<a href>`                           | `button()`          |
| `sb-callout`          | `tone`, **`heading`**, `description`, `heading-level`, `announce`, `dismissible`                                                                                    | `action`, `returnFocus`; rich `heading` and `description`                                                 | `dismiss`                                       | `[data-callout-heading]` and other lines         | `callout()`         |
| `sb-card`             | `size`, `tone`                                                                                                                                                      |                                                                                                           |                                                 | (children are content)                           | `card()`            |
| `sb-checkbox`         | field attributes without `hint`; `checked`, `layout`                                                                                                                | `indeterminate`                                                                                           | `input`, `change`                               | `<input type="checkbox">`                        | `checkbox()`        |
| `sb-checkbox-group`   | `label`, `name`, `disabled`, `required`, `layout`, `select-all-label`                                                                                               | **`items`**, `value`                                                                                      | `input`, `change`                               |                                                  | `checkboxGroup()`   |
| `sb-conflict-notice`  |                                                                                                                                                                     | **`conflicts`**, **`store`**, **`keepMine`**, `describe`, `fieldLabel`, `formatValue`, `returnFocus`      |                                                 |                                                  | `conflictNotice()`  |
| `sb-data-list`        |                                                                                                                                                                     | **`items`**                                                                                               |                                                 |                                                  | `dataList()`        |
| `sb-date-picker`      | field attributes; `mode`, `value-start`, `value-end`, `min`, `max`, `locale`, `size`, `placeholder`, `autocomplete`, `text-entry`, `start-label`, `end-label`       | `presets`, `parse`                                                                                        | `input`, `change`                               |                                                  | `datePicker()`      |
| `sb-declarative-form` | **`submit-label`**, `submitting-label`, `cancel-label`, `hide-cancel`, `hide-actions`, `form-id`, `disabled`, `readonly`                                            | **`fields`**, **`initialValues`**, **`parse`**, **`commit`**, `commitError`, `body`, `testIds`, `loading` | `draft-change`, `form-cancel`, `loading-change` |                                                  | `declarativeForm()` |
| `sb-empty-state`      | **`heading`**, `description`, `heading-level`, `size`, `announce`                                                                                                   | `icon`, `action`; rich `heading` and `description`                                                        |                                                 | `[data-empty-state-heading]` and other lines     | `emptyState()`      |
| `sb-error-state`      | **`message`**, `layout`, `action-label`, `action-pending`, `secondary-action-label`, `secondary-action-pending`                                                     | `testIds`; rich `message`                                                                                 | `action-activate`                               | `[data-error-state-message]` and actions         | `errorState()`      |
| `sb-file-input`       | field attributes without `value`; `accept`, `multiple`, `max-size`, `max-files`                                                                                     | `files`, `fileStates`                                                                                     | `input`, `change`                               | `<input type="file">`                            | `fileInput()`       |
| `sb-input`            | field attributes; `type`, `size`, `placeholder`, `autocomplete`, `inputmode`, `enterkeyhint`, `maxlength`                                                           | `prefixAddon`, `suffixAddon`                                                                              | `input`, `change`                               | `<input>`                                        | `input()`           |
| `sb-item`             | **`heading`**, `description`                                                                                                                                        | `media`, `actions`; rich `heading` and `description`                                                      |                                                 | `[data-item-heading]` and other lines            | `item()`            |
| `sb-number-input`     | field attributes; `min`, `max`, `step`, `large-step`, `locale`, `size`, `placeholder`, `autocomplete`                                                               | `formatOptions`                                                                                           | `input`, `change`                               |                                                  | `numberInput()`     |
| `sb-otp-input`        | field attributes without `hide-label`; `length`                                                                                                                     |                                                                                                           | `input`, `change`                               |                                                  | `otpInput()`        |
| `sb-pagination`       | **`page`**, **`page-count`**, `sibling-count`, `label`, `silent`                                                                                                    | `pageLabel`, `compactPageLabel`                                                                           | `page-change`                                   | `<a>` in a list                                  | `pagination()`      |
| `sb-progress`         | `label`, `value`, `max`, `indeterminate`, `size`, `tone`                                                                                                            |                                                                                                           |                                                 |                                                  | `progress()`        |
| `sb-reject-notice`    |                                                                                                                                                                     | **`rejects`**, **`store`**, **`reapply`**, `describe`, `returnFocus`                                      |                                                 |                                                  | `rejectNotice()`    |
| `sb-side-nav`         |                                                                                                                                                                     |                                                                                                           |                                                 | (children are content)                           | `sideNav()`         |
| `sb-skeleton`         | `shape`                                                                                                                                                             |                                                                                                           |                                                 |                                                  | `skeleton()`        |
| `sb-slider`           | field attributes without `hint`, `error-message`, `invalid`; `mode`, `value-lower`, `value-upper`, `min`, `max`, `step`, `large-step`, `lower-label`, `upper-label` | `marks`, `valueText`                                                                                      | `input`, `change`                               | `<input type="range">`, single value only        | `slider()`          |
| `sb-sparkline`        | `label`, **`color`**                                                                                                                                                | **`data`**                                                                                                |                                                 |                                                  | `sparkline()`       |
| `sb-spinner`          | `label`, `size`                                                                                                                                                     |                                                                                                           |                                                 |                                                  | `spinner()`         |
| `sb-switch`           | field attributes without `hint`; `checked`                                                                                                                          |                                                                                                           | `input`, `change`                               | `<input type="checkbox">`, given `role="switch"` | `switchControl()`   |
| `sb-sync-status`      | `offline`, `pending`, `retrying`, `unanswered`                                                                                                                      |                                                                                                           |                                                 |                                                  | `syncStatus()`      |
| `sb-tabs`             | `label`, `labelledby`, **`value`**, `orientation`, `tab-class`                                                                                                      | **`tabs`**                                                                                                | `tab-change`                                    |                                                  | `tabs()`            |
| `sb-textarea`         | field attributes; `rows`, `size`, `placeholder`, `autocomplete`, `maxlength`                                                                                        |                                                                                                           | `input`, `change`                               | `<textarea>`                                     | `textarea()`        |

`sb-slider` and `sb-date-picker` have `mode="range"`. A slider always has a value, so `required` never fails it. Every field needs a name, from `label`,
`labelledby`, an outside label or the authored markup. For
`sb-checkbox-group`, `value` is the array of checked values, and `items` no longer carries `checked`
except as the default.

### `@statebloom/view`

| Element           | Attributes                                                                                                                                                 | Properties only                                                                                                                                                        | Events                          | Factory                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------- |
| `sb-combobox`     | field attributes without `hint`, `error-message`, `invalid`; `placeholder`, `empty-label`                                                                  | **`options`**                                                                                                                                                          | `input`, `change`               | `combobox()`                                   |
| `sb-command`      | **`label`**, `placeholder`, `empty-label`                                                                                                                  | **`items`**, `filter`                                                                                                                                                  | `query-change`, `item-activate` | `command()`                                    |
| `sb-dialog`       | `open`, **`heading`**, `description`, `placement`, `size`, `alert`, `persistent`, `swipeable`                                                              | **`body`**, `footer`, `initialFocus`, `fallbackFocus`, `beforeClose`                                                                                                   | `dialog-close`                  | `openDialog()` and `openDrawer()` in `ui` stay |
| `sb-reorder-list` |                                                                                                                                                            | `commit`, `itemLabel`                                                                                                                                                  | `item-move`                     | `reorderList()`                                |
| `sb-table`        | **`caption`**, **`row-height`**, `viewport-height`, `overscan`, `multiselectable`, `selection-column`, `reorder-column`, `global-filter`, `count`, `start` | **`columns`**, **`rows`**, **`rowId`**, `rowLabel`, `commitMove`, `rowAttrs`, `rowTestId`, `sort`, `filters`, `selection`, `keymap`, `gridTemplateColumns`, `announce` | the eight it declares today     | `table()`                                      |
| `sb-virtual-list` | `label` and the grid attributes of `sb-table`                                                                                                              | the grid properties of `sb-table`                                                                                                                                      | the seven it declares today     | `virtualList()`                                |

The elements above are the ones that took options. Of the others, `sb-accordion` and `sb-toggle-group`
have the boolean attribute `multiple`, and `sb-popover` has `placement` (#836, ADR-0048 §1).

`row-height` is a number of pixels or a CSS length, such as `calc(1lh + 0.75rem)`. The property holds a
number for plain digits and the text otherwise. `auto` makes each row as high as its text, once the page has
called `enableGrowingRows()` from `@statebloom/view/growing-rows`; without that, and with more than 1,000,000
rows, the rows have the height of `calc(1lh + 0.75rem)`. `viewport-height` stays a number of pixels.

`multiselectable` is false unless it is set, in every case. Today a grid without a `keymap` always
allows several rows, and one with a `keymap` follows `onSelectionChange`. `selection-column` puts a
column of checkboxes first, named by `rowLabel`, and has an effect only with `multiselectable`.

`reorder-column` puts a column of handles in the grid, by which the user moves a row (#1160), once the page has called
`enableReorderableRows()` from `@statebloom/view/reorderable-rows`. It reports a move with `item-move` and stores it with
`commitMove`, as `sb-reorder-list` does with `commit`. The name differs because these two elements also commit the edit of
a cell. In a window of a larger result a neighbour that is not loaded is `undefined` in the event, and `null` stays "there
is none". The column is the first where the main pointer is fine and the last where it is coarse, and its place in the
document and in `aria-colindex` is the one on the screen. While `sort` is set no row can be moved. With a filter the event
counts the rows shown.

In `sb-virtual-list`, `label`
takes the place of `caption` as the required name.

## What breaks

Nothing is published, so these reach only this repository and people who built from source.

| Change                                                                              | Call sites affected                                                                                                      |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `configuration` and the `…Configuration` types are gone                             | About 300 assignments in `packages/ui/src`, 110 in `packages/view/src` and 110 uses in `examples`, most of them in tests |
| `onChange` and similar inside the object                                            | Use the event, or the factory's callback                                                                                 |
| `button({ on: { click } })`, and its other handlers                                 | `button({ onClick })` and so on                                                                                          |
| `title` on empty state, item, dialog, `openDialog()` and `openDrawer()`             | `heading`                                                                                                                |
| `dismissable: false`, also on `openDialog()` and `openDrawer()`                     | `persistent`                                                                                                             |
| `selected` on tabs                                                                  | `value`                                                                                                                  |
| `controlled: true`, and a `value` meant as a starting value                         | `value` drives the field; `defaultValue` starts it                                                                       |
| `ariaLabel`, `ariaLabelledby`, `describedBy`                                        | `label` with `hide-label`, `labelledby`, `describedby`                                                                   |
| `id` options on slider and date picker                                              | `id` on the tag                                                                                                          |
| Events `items-change` and `error-state-action`                                      | `change` and `action-activate`                                                                                           |
| `associatedForm`, `serializedFormValue`                                             | `form`, `value` (#560)                                                                                                   |
| `onCommit`, `onCommitError`, `onCancel` and `onDraftChange` on the declarative form | `commit` and `commitError` (their results are used, so they are properties), `form-cancel`, `draft-change`               |
| `checkboxGroup()` returning a handle, and its `tag`                                 | Returns a template                                                                                                       |
| `command(host, options)`                                                            | `mountCommand()`                                                                                                         |
| `sparkline(data, color, options)`                                                   | One options object                                                                                                       |
| `online` on the sync status                                                         | `offline`                                                                                                                |
| `content` on dialog, button and declarative form                                    | `body`; for a button, its children                                                                                       |
| Setting `configuration` to open `sb-dialog`, and `dispose()`                        | `open`                                                                                                                   |
| A breadcrumb entry's `onClick`, a command entry's `run`                             | `item-activate`                                                                                                          |
| Several rows selectable by default                                                  | `multiselectable`                                                                                                        |
| The `configuration` setter of a `FormAssociatedElement` subclass                    | A protected method and the subclass's own properties                                                                     |
| A test that reads the DOM right after setting an option                             | Await `updateComplete`                                                                                                   |

## Layout and text primitives are classes

The stack, cluster, grid, page, heading, text and divider of `@statebloom/ui/layout.css` are classes, so
this contract does not cover them. They take no option that changes behavior, report no event and render
nothing. As a class each works before and without scripts, goes on the element that already says what
the content is (a `<ul>`, a `<form>`, a `<main>`, an `<h2>`) and needs no wrapper, module, manifest or
conformance record. An element would cost all of those and, between a `<ul>` and its items, would break
the list. In return `data-gap` and `data-size` are not type-checked, and the `sb-` of the class names
does not follow a custom tag prefix.

## Consequences

Positive:

- A page without a framework, a server-rendered template and a CMS can use the catalog.
- With an authored control, the browser supplies autofill, validation, submission and form reset, and
  the field works without scripts.
- `tsc` checks options and infers callback parameters. No template linter is needed for that.
- One guard can compare every element with this record (#570).

Costs:

- Seven controls (button, input, file input, textarea, checkbox, switch, single-value slider) have two forms to
  build, style and test. A checkbox and a switch are a `<button>` with a role today, so their authored
  form needs its own styles.
- An application that hydrates has to write `defer-hydration`, and forgetting it loses typing.
- The authored form is longer than `<sb-button>Save</sb-button>`, which people will try first.
- Each authored control costs one `MutationObserver`. #559 records the mount cost before and after.
- A host that rewrites `class` on an authored control removes the element's classes until the observer
  runs, which is before the next paint.
- Rendering in a microtask means code that measures the DOM after a write has to wait.
- The controls limited to the attribute form show nothing before scripts load. #568 covers the layout
  until they are defined and the scaffold's `<noscript>`. Using them without script takes the fallback
  that #1182 documents for each.

## Rejected alternatives

- **Keep `configuration` beside the properties, as a bulk setter.** Two ways to set each option need a
  rule for which wins, and template linting stays broken on that path. The factory already takes one
  object.
- **Publish `configuration` as deprecated and remove it later.** ADR-0040 rejects an alias in the first
  version, because people and agents learn it.
- **Accept JSON in an attribute.** It would be a private format with its own escaping and error rules,
  and no tool could check it.
- **Move the children into a rendered control once,** as `inputs.content` does. The probe shows React
  losing the button without an error, and unmounting the subtree when a child goes.
- **Shadow DOM slots.** Children stay live, but utility classes and the override contract stop at the
  shadow root. In the probe a `<button>` inside the shadow root did not submit the form around it.
  Labels and popover targets would also have to be rebuilt.
- **Attributes only, with children rejected.** Smallest to build. Nothing would be usable before
  scripts load, and the element would keep standing in for native form behavior everywhere.
- **Make the tag itself the control,** with `role="button"` and a tab stop. It would need its own
  keyboard handling and form submission, which `<button>` has.
- **Change the UI package only.** The combobox would differ from every other field, and changing it
  after the first publish would break adopters.
- **Attributes for every option of `sb-select` and other compounds.** Out of scope: they are already
  written in HTML, which leaves them unusable without script; see §4, "Which elements
  take a form in native HTML".
