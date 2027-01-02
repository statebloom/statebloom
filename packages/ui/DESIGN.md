# @statebloom/ui design notes

This document records why the package's source files are built the way they are: the trade-offs
and rejected alternatives that the file headers leave out. The consumer contract is in
[README.md](./README.md); each section here names the source file it explains.

## accordion.ts

`accordion.ts` in `@statebloom/view` ships no CSS, and its four parts render nothing, so this module
follows `radio-card.ts`: class-string functions the consumer applies through `class`, with no option
on the primitive and no change to it. There is one function per part, plus
`accordionHeadingClass()` for the heading the consumer wraps each trigger in. The APG pattern asks
for that heading and the primitive renders none, and without preflight a bare `<h3>` brings the
browser's margin and font size, which would break the row. The heading level stays the consumer's.

The trigger is the full-width row and the one focusable element of its item, so the ring sits on it
directly. The ring is inset: the row is flush with the Root's border, and an offset ring would draw
over the border and the neighbouring rows. The Root clips its children to its radius so a hovered
first or last row keeps the rounded corners; panel content keeps the panel's `px-4` of room inside
that clip.

The open/closed indicator is a chevron drawn by the trigger's own `::after` from a right and a bottom
border, rotated 45 degrees (pointing down) when closed and 225 degrees (pointing up) when open. A
pseudo-element is the only way a class string can add a glyph without adding an element, and it has
no content, so assistive technology reads only the trigger's text and `aria-expanded`. Direction is a
shape change, so it survives forced colors, where a colour or background change would be replaced;
the borders are `currentColor`, so the chevron takes the forced text colour, and `GrayText` on a
disabled row. Only `rotate` and `translate` transition, both compositor properties, and
`motion-reduce:after:transition-none` makes the change instant. The panel itself shows and hides
instantly: the primitive switches `hidden="until-found"`, and animating the height is ruled out
(`pnpm run check:layout-animations`).

States are the trigger's `:state(open)` and `:state(disabled)`, both already declared in
`variants.css`. The item also sets `:state(open)`, but the trigger carries every state the look
needs, so the item class has no state selector. Disabled is muted text and, under forced colors,
`GrayText` plus `line-through`, for the reason `segmented-control.ts` gives: `GrayText` alone does
not resolve to a distinct value under emulation. The trigger keeps the block floor from
`target-size.ts`; its padding already exceeds 24 CSS px in both densities, and the floor makes that
hold for a `class` override that removes the padding.

The panel's padding applies only while it is open. The primitive writes `padding: 0` inline on a
collapsed panel (its `content-visibility: hidden` does not contain padding) and clears it on expand,
so the class padding returns with the content.

## app-shell.ts

**The same `<nav>` in both forms.** A drawer would have to take the author's `<nav>` in, and an element never
moves a node it did not create (ADR-0041 §4). `popover` works in place. The panel is not modal: the page
behind it can be reached, so the panel closes when focus goes elsewhere (WCAG 2.4.11).

**The button comes before the `<header>`.** The nodes an element adds come after the author's children
everywhere else. Here that would put the button after `<main>` in the Tab order, although it is at the top.
With the button before the header, Tab goes from the skip link to the button, into the open panel, and on to
the header.

**The header leaves room for the button.** The button is laid over the start of the header in a box without
height, so the header's background and line go across the whole width. A header with `position: sticky` would
stay while the button scrolls away, which the docs say.

**One source for the breakpoint.** A container query cannot style the container itself, and script that
compares widths has to know the size of a `rem` and hears nothing when it changes. So CSS computes an empty
box from the width of the shell less 48rem, and a `ResizeObserver` watches that box. The box has a
height, out of the flow: a hidden box is 0 by 0, so a shell that is shown on a narrow screen reports a change
of size too. `pre-upgrade.css` cannot
ask an observer. It wraps a flex row whose two parts need 15rem and 33rem, which is the same width, and
hides the links with a container query at 48rem. `app-shell.browser.test.ts` compares the two at the
breakpoint.

**The column comes back 20px later than it goes.** Hiding the column can make the page short enough to lose
its scrollbar. The shell is then wider by that scrollbar. At one breakpoint for both directions it would
change its form again and again.

**Focus.** The button takes the focus before the `<nav>` is hidden, since a browser drops focus from a hidden
element to `<body>`. After Escape in the panel it does so two frames later: NVDA is told of the focus at once
and of `aria-expanded` with the next frame, and says "expanded" for a panel that closes in the same task. For
those frames the button has no `popovertarget`, from which browsers take the state of the panel in place of
the attribute. A plain button with `popovertarget` is read as "expanded" too. When the column comes back, the
browser closes the popover and moves the focus to the button, which goes away, so the shell puts it back on
the link that had it. If the button itself had the focus, the `<nav>` takes it.

**No modes and no options.** The application writes the three landmarks, so their names and ids are its own.
Icons without text in place of the column would hide the names of the links. That is another design.

## breadcrumb.ts

Breadcrumb uses a template function because its whole render is a pure function of the
caller-owned `items` trail, and a followed crumb is reported outward through `onItemActivate`, the
same controlled idiom as `pagination.ts`'s `onPageChange`. It reuses `pagination.ts`'s `<nav>` convention
with `aria-current="page"` on the active item rather than introducing a second one.

The list uses `<ol>` to express order. In a pagination strip any page button could in principle come
first; in a breadcrumb trail the order is the information, the ancestry path from the root to the
current page.

The current crumb is plain text, never a link, even though every `BreadcrumbItem` takes an `href`,
so a caller can map straight from a path array. This follows the GOV.UK
Design System and MDN's breadcrumb pattern rather than the APG example markup, which links the
current page to itself. A link to the page the user is already on is either dead or needs
caller-side special-casing to swallow the click, and `aria-current="page"` already tells assistive
technology which crumb is current without presenting it as an interactive affordance.
`pagination.ts` reaches the same conclusion for its own `aria-current`.

A crumb often takes its `href` from stored or synced data, so each one goes through `safeUrl` from
`@statebloom/view`. A crumb whose URL could run script (`javascript:`, `vbscript:` or `data:`) renders
its label in a plain `<span>`, so the trail keeps its place names. It is not an `<a>` without `href`:
that is not focusable, so a click handler on it would work with a pointer and not with a keyboard. It
has no `aria-current`, since it is not the current page. An action, such as `javascript:void(0)` with a
click handler, belongs in a `button()`. `avatar.ts` writes its image `src` without the check: an image runs
no script, and SVG `data:` images are supported.

Separators are explicit `<span aria-hidden="true">` nodes, never CSS `content`, which some
browser and assistive-technology combinations expose. An explicit node is unambiguous and can be
asserted directly; `pagination.ts` uses the same strategy for its ellipsis. The glyph is `/` rather
than a chevron (`›`, `>`): a chevron points toward the current page and would have to flip under
`dir="rtl"`, while a slash has no direction.

A list the author wrote in `<sb-breadcrumb>` takes no added nodes, because the element changes none of
the author's children. Its separator is a pseudo-element that draws a slanted line with an empty
`content`, so there is still no generated text. The URLs are the author's own markup, which the element
neither reads nor writes, so there is nothing for `safeUrl` to check.

Right-to-left needs no dedicated work. The trail is a flex row, and the flex main axis follows the
writing mode, so under `dir="rtl"` the crumbs reverse and read start to end with no `ms-*`, `me-*`
or `rtl:` authoring. Each crumb is its own Tab stop, with no roving tabindex or arrow-key
navigation, so there is no keyboard inversion either.

A crumb link is 24px high at every density, so it meets WCAG 2.2 SC 2.5.8 by size and not by the space
around it, which compact density takes away. With a coarse pointer it stays 24px: it is text in a line
that wraps, and a 44px line would make a trail of three lines as high as a card.

There is no tone axis, so `TONE_FORCED_COLORS_CLASS` does not apply. The current crumb differs from
the others by element (`<a>` against plain text) and by weight (`font-medium`), never by colour alone,
so the distinction survives forced colors and a colour-only WCAG 1.4.1 check.

For reflow at 320px (SC 1.4.10) a breadcrumb trail has no compact form that keeps the same
information: dropping middle crumbs deletes navigation. The trail therefore wraps (`flex-wrap`)
unconditionally, the same answer `pagination.ts` gives for its numbered range, and needs no
container query. The gallery's long-trail entry shows it, and `pnpm check:gallery` fails a demo
that is wider than its frame at 320 CSS px in the light theme.

## button.ts

Button is a template function (D2 in `guides/design-system-authoring.md` §3): stateless
primitives tree-shake cleanly, carry no registration lifecycle or tag-prefix surface, and move
between hosts without rework. `<sb-button>` renders it for hosts that do not render lit templates. It belongs to
the generic layer, so it carries only the industry-standard `variant`/`size`/`tone` axes and no
domain concept.

Under ADR-0008 Button emits no `data-*` state. Its one state, `disabled`, has a native home (the
`disabled` attribute and the `:disabled` variant), and a redundant `data-disabled` would duplicate
it.

A toggle button is a `button()` with `aria-pressed` passed through `attrs`, and the look follows the
attribute. The pressed signal is a 2px `currentColor` frame on `::after` rather than a background
change: the same rule then works on all four variants and every tone, a border survives forced
colors (a background or an inset shadow does not), nothing changes size, and the focus ring keeps
its own place outside the button. The frame is inset 2px so that on `primary` the fill surrounds it;
at the edge, the contrast-coloured frame would blend into the page.

`loading` deliberately avoids the native `disabled` attribute. `buttonBase` dims a disabled button
with `disabled:opacity-50`, which reads as inert, and a loading button is busy rather than inert:
dimmed, it looks broken. Loading therefore pairs `aria-busy="true"` with `aria-disabled="true"` and
a `pointer-events-none`/`cursor-wait` class, and guards the `@click` binding itself, so the button
stays at full opacity and keeps focus, as in the Radix and MUI loading buttons. The children stay
in the DOM at full size inside an `opacity-0` wrapper so the button keeps its loaded width, and a
spinner span is centered over them (`relative` on `buttonBase`, `absolute inset-0` on the overlay).
The spinner is a bordered span using `border-current`, so it takes the button's text colour on every
variant and tone. `./spinner` is not used because its fixed `border-accent-strong` disappears on a
`primary` button's accent fill, and a new inline SVG would break the `design-token-inline-svg`
guardrail.

The island stylesheet has no reset, so a native control keeps the browser's own font. Every class
string that styles one with text therefore sets `font-[family-name:inherit]`. A new native control is
listed in `native-control-font.node.test.ts`, as covered or as an exception with a reason.
For the same reason every element with a browser margin, padding or border that a component renders
sets its own (#657), so a page with `styles.css` alone lays out like one with Tailwind's preflight.
`browser-margins.test.ts` renders each component both ways and compares them. In a `space-y-*`
container a plain `m-0` beats the spacing, which has no specificity, so an element that may be followed
by another takes `last:my-0`.

Each handler is `on` plus the DOM event's own name, so there is no guessing (`onDblclick` for
`dblclick`, never `onDoubleClick`). lit-html event bindings are static (a dynamic `@${name}=` is not
possible), so the handlers are a curated set of static bindings. A directive-based dynamic binder is
not used: it adds a listener-lifecycle and re-render leak surface for no gain over the curated set, and
the template check (`pnpm check:templates`) reads the name of a static binding.

Only the activation events carry the loading guard. Keyboard activation (Enter, Space) reaches the
button as a synthetic `click`, which is already guarded, so swallowing a raw `keydown` or `focus`
while busy would hide legitimate observation without blocking any action. `pointerdown` and
`pointerup` need no guard because `pointer-events-none` stops the platform from dispatching them.

Callbacks of value controls (`onInput`, `onChange`) receive the value first and the event second. A
button has no value, so its handlers receive only the event.

`<sb-button>` takes a button the author wrote or renders one (ADR-0041 §4). An authored button keeps
its children where they are, so the loading look cannot wrap them as `button()` does. Its text is
painted with a transparent `-webkit-text-fill-color`, which leaves `color` alone, so the `::after`
spinner can still draw itself in `currentColor`; child elements get `opacity-0`. `::after` is also the
pressed frame, so a button that is pressed and loading shows the frame. The element stops the click of
a loading button in the capture phase on the tag, before any listener of the page. An `<a href>` gets
the same classes and `no-underline`.

Icons are ordinary children rather than `leadingIcon`/`trailingIcon` options: one extra child does
not justify a wider options surface. `buttonBase`'s `gap-2` spaces any icon and label in either order,
and leaves a text-only button unchanged. `size: 'sm'` icons (16px) match the button's
`text-sm`/`text-base` type scale.

## callout.ts

**The name.** Other libraries call this an alert. A factory `alert()` would pass the type check without its
import and open `window.alert`, and the word promises `role="alert"`, which this component does not have.

**Not an alert and not a live region.** A region that enters the page together with its text is often not
read, and a message that is in the page as it loads should be read in place. `announce` sends the text to the
shared polite region, as in the empty state. An urgent failure is `errorState()`.

**Its own glyphs.** Every other icon of the package is a name in the host's catalog (`icon()`). A callout
from plain HTML has to show its tone without one, and the shape of the glyph is what tells the tones apart
without color, so `callout-icons.ts` draws them.

**Closing.** The element sets `hidden` on its own tag and does not remove itself, since the tag is the
host's. Focus moves when it was inside the callout or on nothing: WebKit does not focus a button that is
clicked, so after a click there is no focus to lose and `<body>` would be left. The places are found before
`dismiss` is fired, because a listener may remove the callout.

**Narrow with large text.** The glyph, the close button and the padding grow with the text, and at 320 px
and 200% they leave the text column about a button's width, less in a wide font. So the box wraps: a column
narrower than its basis takes the whole width, under the glyph, and the close button follows it at the
end, in the order of Tab. A container query was not used, since `container-type` makes the box's intrinsic
width zero.

## card.ts

A region is a child of the card with a hook attribute, and the card styles it with a variant on its own
classes. `<sb-card>` cannot wrap or move a child of the page (ADR-0041 §4), so the factory writes the
same hooks and there is one set of rules.

The card never sets `overflow`: clipping it would cut the focus ring of a control at its edge. The
media region clips instead, to the card's radius, and stops while something in it has the focus.

A card with any region has no padding, so that the media reaches the edges also in a card without a
`data-card-body`.

Some tones are underlined in forced colors and in print. An underline on the card would also go through the
text of a button in a flex row in the footer. So a card with a footer has it on the other regions.

## checkbox-group.ts

The group owns the summary's derived state and the toggle-all commit. `checkboxGroupSummaryState()` is a
three-line pure function, but leaving it to call sites would make every consumer re-derive the same
three-way fold, the duplication a composition exists to remove. The `label` has no default for the
reason `dialog.ts` gives for action labels: it is call-site copy, and a made-up default would be wrong
more often than right.

The markup is `<fieldset>`/`<legend>`. There is no ARIA role for a checkbox group (as `radiogroup`
exists for radios), and the APG checkbox example uses this native grouping. The native cascade of the
disabled fieldset disables the boxes, and each box carries `disabled` as well, because its look and
`data-disabled` follow its own attribute.

`aria-required` is not allowed on a `group`, and on each box it would claim that every item is required. So
a required group says it in words, as the `checkboxes` of a declarative form do: hidden text ends the
legend. Without a legend the text is the description, because the name comes from outside.

The element renders the boxes itself, with the markup of `checkbox-markup.ts`, and does not nest
`<sb-checkbox>` tags. A nested tag would be a second control in `form.elements` with no value of its own,
and each would add an element, an `ElementInternals` and an observer to every item.

`checked` of an item is only its default. The value is the array of the checked values, so the
host writes one option to drive the group, and items can be created anew on every render without undoing
what the user chose. An item that arrives after the user's first choice is in no such array: it shows its
own default until the next choice.

When a removed item's box has focus, focus moves to a neighbour that can take it: the user stays in the
list they were working in (`<body>` would send them to the top of the page).

Toggle-all leaves disabled items alone, the same posture as `radio-group.ts`'s arrow navigation, and
reports nothing when no item changes.

## checkbox.ts

A checkbox the author wrote is drawn with a background gradient and a CSS mask, because an `<input>` has
no children. The browser toggles, submits and validates it, and Enter submits the form on its own.

A checkbox has a third state that a switch does not: indeterminate, the "select all" summary over
mixed children. ADR-0008's `data-state` idiom extends to three values without changing shape, and
`aria-checked` maps to it one to one. A native checkbox's `indeterminate` is an IDL property with no
content attribute and no effect on `.checked` or form submission, and this element matches that:
`indeterminate` is a property without an attribute and only drives `data-state` and `aria-checked`. A form
reset brings back a mixed state that the user's click resolved, because the host still means it.

Activating an indeterminate checkbox resolves to `checked=true`, as a click on a native
indeterminate checkbox does: the click settles the ambiguity to a boolean rather than cycling through
a third visible step.

The APG checkbox pattern lists only Space, matching the native checkbox, on which Enter does not
toggle and, inside a form, submits it. `<sb-checkbox>` cancels the button's native Enter click and
clicks the form's default button, the first submit button, as the browser does for a native control: a
disabled or loading one submits nothing, and `event.submitter` is the button. A form without one gets
`requestSubmit()`. Toggling on Enter would make `<sb-checkbox>` behave unlike the
control it stands in for, so this is the one keyboard difference from `switch.ts`.

The indicator glyphs are drawn in CSS because the `design-token-inline-svg` guardrail in
`pnpm run check:design-tokens` bans new inline SVG in a file that has none, and the shared icon
registry has no bare check or minus glyph. The check mark is a small box with `border-b-2 border-r-2`
rotated 45 degrees, with `-translate-y-0.5` to re-centre its optical weight; the dash is a short filled
bar.

The card layout (`layout: 'card'`) is visual only. It nests the
button in the `<label>`, the native "wrap the control" pattern. A `<button>` is labelable, so a click
anywhere in the card reaches it through the same bindings with no new listener, and the card still
has exactly one focusable element. The card shows two focus rings on purpose: the box keeps the ring
every layout has, and `has-[:focus-visible]:` rings the whole card so a keyboard user's position is
obvious at the scale the card promises. Under forced colors the background and accent border are
overridden, so `border-2` and the `Highlight` keyword mark both the checked and indeterminate states,
as the gallery's radio-group and toggle-group cards do. Disabled card text uses
`data-[disabled]:text-text-muted` because opacity on a container fades its text below readable
contrast; the button keeps `disabled:opacity-50`, which fades only the control. The card sets no
height and is `w-full`/`min-w-0`, so it reflows in whatever wrapping layout the caller gives it.

## Elements of the template functions

Every element here is declared with `declareElement()`; packages/view/DESIGN.md,
"declared-element.ts", has the reasoning, and ADR-0041 the interface.

The template functions suit code that writes lit templates. A React, Vue or plain DOM host cannot use
them, so each also has an element. The element calls the template function and adds no markup of its
own, so the two forms cannot drift.

`<sb-card>` and `<sb-badge>` hold arbitrary content. A framework adds, removes and changes children on
every render, while `defineView`'s projection reads them once (ADR-0017), so these two style their own
tag and render nothing. For the other elements the content sits in named regions inside markup the
element renders. Two writers in one parent would break the one-writer rule, so the host passes that
content through attributes and properties. Text covers most of it, and a DOM element covers the rest:
the element places the node, and the host stays the only writer of what is inside it.

A rendering element's tag is `display: contents`. Several templates size their root in percentages
(`w-full`) or are flex and grid items, and an extra box between them and the page's layout would change
both. Because the tag has no box and no role, there is one node with the role and the name, the one the
template renders.

`errorState()` and `breadcrumb()` report through one callback each, and their elements through one
event, so the callback of a factory and the event of its element carry the same detail.
`rejectNotice()`'s `reapply` and `store`, and `conflictNotice()`'s `keepMine` and `store`, are awaited and
`describe` returns text; an event cannot replace either, so they are properties.

The tabs and avatar elements hold state, so `tabs()` and `avatar()` return the tag.

## data-list.ts

Data List is a template function because its render is a pure function of the caller-owned `items`
with no interaction state of its own.

A `<dl>` may hold its `<dt>`/`<dd>` pairs directly or inside one `<div>` per group; both are valid
HTML. This primitive uses direct children for a mechanical reason. The two-column layout is a CSS
grid on the `<dl>`, and only direct children are grid items (short of `subgrid`). Group wrappers would
need `display: contents` to take part in the grid, and `display: contents` has a record of
accessibility bugs: some Safari and VoiceOver versions dropped such elements' content from the
accessibility tree, not just their box. Direct children avoid that risk, match the oldest and most
widely supported content model, and keep the HTML-AAM mapping (`<dt>` to `term`, `<dd>` to
`definition`) independent of how a browser handles `display: contents`.

The `<dl>` is `grid grid-cols-1` and becomes `grid-cols-[max-content_1fr]` from a `26rem` container
width, where `<dt>` and `<dd>` take `col-start-1` and `col-start-2`. Grid auto-placement puts each
explicitly columned item on the next open row, so several `<dd>`s for one `<dt>` stack in the value
column. `26rem` is `pagination.ts`'s threshold: both answer whether there is room for the wider
layout, and one shared threshold keeps reflow consistent instead of adding a breakpoint per primitive.
Both use it as the `@sb-sm:` variant, the `--container-sb-sm` token in `tokens.json`.
The query measures a wrapper's `@container`, so a data list in a narrow sidebar
degrades as it would in a narrow viewport: below the threshold it is a single column, never two
squeezed ones, which is what breaks first under text-spacing overrides. The gallery's
narrow-container demo shows it, and `pnpm check:gallery` fails a demo that is wider than its frame at
320 CSS px in the light theme.

Several `<dd>`s per `<dt>` (several phone numbers for one contact) is the textbook `<dl>` case, and
each value renders its own `<dd>` right after the shared `<dt>`, the shape the description-list
mapping expects.

There is no tone axis. A data list is pure structure with no border, background or status colour,
so there is nothing for a forced-colors override to keep, and `TONE_FORCED_COLORS_CLASS` does not
apply. Its link to the tonal ramp is the muted term (`text-text-muted`) against the normal value
(`text-app-fg`), the same pairing `breadcrumb.ts` uses for non-current against current crumbs.

There is no `aria-live`: the content is static per render, and async status changes go through the
shared announcer, never a primitive's own live region. A caller that swaps values after an async
action announces that itself.

Target size does not apply: the list renders no controls of its own. A caller that puts a control in
a `<dd>` owns its target size, as with `item.ts`'s `actions`. Right-to-left needs no work: grid
column tracks follow the inline axis, so the columns mirror under `dir="rtl"`.

## date-picker.ts

The consumer contract and most of the design reasoning for the date picker are in the README:

- [`date-picker`: the calendar dialog](./README.md#date-picker-the-calendar-dialog)
- [`date-picker`: sizes](./README.md#date-picker-sizes)
- [`date-picker`: direct text entry](./README.md#date-picker-direct-text-entry)
- [`date-picker`: typed entry in range mode](./README.md#date-picker-typed-entry-in-range-mode)
- [`date-picker` and `slider`: native form participation](./README.md#date-picker-and-slider-native-form-participation)

## dialog.ts

`DialogElement` in `@statebloom/view` owns everything that makes a modal correct: the native
`<dialog>` with `showModal()`, the focus trap (moving focus itself on every Tab), initial focus
that keeps an `autofocus` element in the body and never scrolls a long text to its action, focus restore with a fallback when the invoker is gone,
Escape through the native `cancel` event, a backdrop hit-test by coordinates so a click on the
dialog's own padding does not discard form state, `aria-labelledby`/`aria-describedby`, and
small-viewport height containment. This module composes it and adds only the handle, the role and
the body shape.

The message catalog has no action labels. `DialogElement` takes its close button's label from the
catalog because the caller never sees or configures that button. Action labels are the opposite case:
"Delete project" or "Keep editing" is the decision the caller is making, never boilerplate, and a
built-in "OK" or "Cancel" would be wrong more often than right. An application's default such as
`i18n.t('common.cancel')` is application policy, which the two-layer split keeps out of the generic
layer. The application resolves the string and passes it down.

`openAlertDialog()` does not force `persistent`, unlike shadcn's AlertDialog:

- The APG Alert and Message Dialogs pattern says when to use the role without requiring Escape
  suppression, and the underlying Dialog (Modal) pattern still lists Escape as closing it.
- Suppressing Escape is the ingredient of a keyboard trap (WCAG 2.1.2). It is defensible only because
  `DialogElement` always renders an explicit close control. That makes suppression a legitimate
  option, but unsafe as a default.
- A confirmation of a deletion usually should still close with Escape: Escape means "cancel",
  the safe outcome.

What `openAlertDialog()` does add is semantic: the explicit role and a required `description`, so the
APG expectation that the message is referenced by `aria-describedby` is guaranteed by the types
rather than left to each call site.

Registration happens when `openDialog()` is first called, never at module load, so one call is all an
adopter needs, while a host that bound its own tag passes it and hits `defineElement`'s
same-constructor no-op path.

The actions are in the overlay's `footer` and not in its `body`, so they stay in view under a long
text. A sticky row inside the scrolling content was the other way. It covers a control that focus
scrolls under it, and the overlay could not tell such a control from one in view. A footer that is
always in view must not take the initial focus on a text nobody has read, so it takes it only when the
whole body shows (#665).

The module adds no background, border or colour-coded state (the surface is `DialogElement`'s), so
`tone-forced-colors.ts` has nothing to do here. A dialog announces itself by being a modal `<dialog>`
with an accessible name (and, for `alertdialog`, a description); it must not also push a live-region
message.

`dispose()` closes the dialog and restores focus in the call, and removes the element once it has faded out
(ADR-0049). It learns when from the animations on the `<dialog>`, so `@statebloom/view` needs no public name for it.
The next overlay that opens removes the ones still fading, after it has opened: the same dialog opened again has
the same ids, and a `<label for>` would find the old field. The drawer's `dispose()` cancels its slide first, so it
removes the element at once.

## drawer.ts

The drawer composes `DialogElement` exactly as `dialog.ts` does, and reuses `dialogBody()`,
`dialogFooter()` and `DialogAction` so every dialog body convention (the `class` passthrough, the muted `message`, the
right-aligned `actions`) applies unchanged. The tag rule and the absence of a tone axis, fixed
heights and `aria-live` follow from the same reasoning as in `dialog.ts`.

Placement uses logical names because a primitive uses logical properties by default
(`design-system-authoring.md` §5j). `DialogElement` places an edge drawer with the logical
`start-0`/`end-0` insets, which mirror under `dir="rtl"` without script. `'block-end'` is a physical
bottom anchor on purpose: the block axis never mirrors under `dir`, so there is no logical block-end
distinct from the bottom, and no `'block-start'` is needed.

Setting the drawer's own edge is not enough to put it there. The UA stylesheet gives a modal
`<dialog>` `margin: auto`, `inset: 0` on both axes and a `max-width` and `max-height` short of the
viewport, which together centre it. Each placement therefore resets the margin (`m-0`) and the inset
opposite its edge: `end-auto` for `'inline-start'`, `start-auto` for `'inline-end'` (both logical, so
they mirror with the edge), and `top-auto` plus `max-w-none` for `'block-end'`, which spans the
viewport width. The inline placements are full height (`h-full`, with a `100dvh` ceiling that
replaces the UA `max-height`); `'block-end'` is as tall as its content up to its height cap.
`drawer.placement.browser.test.ts` measures each placement against the viewport edges in both
writing directions.

The slide animation does not mirror on its own: `translateX()` is physical and the cascade cannot
invert it. `drawerEnterKeyframes()` resolves it from `resolveTextDirection(element)`, the same
approach as `slider.ts`'s pointer math and `switch.ts`'s thumb. jsdom has no Web Animations API, so
the running animation cannot be observed in tests; keeping the placement-and-direction decision in a
pure, exported function lets `drawer.a11y.test.ts` prove the mirroring directly.

There is one primitive with a `placement` axis rather than shadcn's Drawer and Sheet. shadcn ships two
because they sit on two libraries with different gesture capabilities (Vaul and Radix Dialog).
A bottom sheet and a side panel are both a modal surface anchored
to an edge. One `DialogElement` backs every modal shape here, so there is no such asymmetry, and the
smaller API wins.

`size` reuses `DialogSize`'s `sm`/`md`/`lg`/`xl` steps rather than a second scale.
`dialog.ts`'s `drawerSurfaceClass()` applies them as a `max-w-*` width cap for inline
placements, the same as the centered dialog, so `w-full` fills a narrow viewport and the step caps a
wide one (SC 1.4.10). `applyOverlayHeightCap()` applies the same magnitudes as a height cap for
`block-end`, combined with the `dvh` viewport limit (the viewport height less 2rem and the safe-area
insets) in one `min()`
declaration, because an inline `max-height` always beats a class; that function's comment covers
the specificity. A short
viewport is contained either way: the step is the preferred cap and the viewport limit wins when it
is smaller.

`swipeable` hands the gesture to `DialogElement`, whose `<dialog>` then fills the viewport around a scroller, with the
panel in it as `[data-dialog-surface]` (packages/view/DESIGN.md, "overlays/dialog.ts"). `slide()` animates that
element in place of the `<dialog>`. Opening and every close but the swipe keep the one slide: a smooth scroll to
the other snap point would be a second exit, with a length that the browser chooses. A drawer that was swiped off
the screen closes without `beforeClose`, so no slide runs where nobody sees it. It is an option because a drawer
can hold input that a stray swipe would lose, and `persistent` turns it off.

Only the edge away from the viewport is rounded. A flush square edge reads as part of the viewport
frame, the right affordance for a slide-in panel.

The slide is one native `Element.animate()` per direction (`slide()`), timed by the base motion
token (`MOTION_DURATION_BASE`, `MOTION_EASE_STANDARD` from `@statebloom/view/element`), as
`design-system-authoring.md` §5c describes. Under `prefers-reduced-motion: reduce` `slide()` plays a short
fade in place of the movement (ADR-0049). Where `Element.animate` is missing (jsdom), it runs nothing and
returns an already-resolved promise. On enter, `openDrawer()` animates the `<dialog>` right after the
element was inserted, which calls `showModal()`.

Exit needs a hook before the dialog closes. `DialogElement` (Escape, backdrop click
or the close button) closes the native `<dialog>`, and the dialog's `open:flex` display utilities
are gated on `[open]` (a bare `.flex` would outrank the UA's `dialog { display: none }` and keep a
closed dialog visible), so once `open` drops nothing is painted. `beforeClose`
is an optional async hook it awaits first. `openDrawer()` passes one that plays
`drawerExitKeyframes()` the same way. As a result:

- The dialog stays open, painted and focus-trapped for the whole animation. The close event,
  `onClose()` and focus restore then run in their usual order, so a caller whose `onClose` calls
  `handle.dispose()` removes the node just after the slide, the exit-then-remove order §5c asks for.
- Under reduced motion the hook plays a fade of the `fast` token instead (ADR-0049).
- The hook is opaque: `DialogElement` awaits a promise and knows nothing about motion. That keeps the
  layering legal, since `@statebloom/view` sits below this package and cannot hold a placement-aware
  animation. Every other overlay sets no hook and closes synchronously; a dialog fades out after that.

No `transform` outlives a slide. A transformed element is the containing block of its
`position: fixed` descendants, so fixed content in an open drawer would sit against the drawer
instead of the viewport. The slide uses the default `fill: 'none'`, so its effect ends with it and
nothing is written to the `<dialog>`'s style. The resting position is the untransformed one, so the
exit starts where the enter ended. Enter and exit share one slide state: a close during the
slide-in reads the computed `transform` (or `opacity`) showing then, cancels the enter and starts the
exit from that value, and `dispose()` cancels whichever slide is running. A cancelled
animation's `finished` rejects, so `slide()` resolves on both outcomes and a close never waits on
a frame, which a hidden tab does not deliver.

## error-state.ts

The banner shares its box with `callout()` (`inline-message.ts`). It stays for a failed load with
Retry: it is always `role="alert"`, and a callout never is.

Error State uses the soft and text `danger-*` tokens and never the button fill `--color-danger`, which is
for actions that delete or revoke: an error is a status verdict.

Recovery actions are labels (`actionLabel`, `secondaryActionLabel`) with one event, rather than a
`TemplateResult` slot like `emptyState`'s `action`. A markup slot would leave hierarchy, the number of actions and the pending
contract to each call site, and common recovery does not need arbitrary markup. Two named options make
the cap structural. Both actions use `tone: 'neutral'`: a retry or "go back" is not a deletion,
so `tone: 'danger'` would misrepresent it, and it is not the error's own verdict, so it
does not borrow `danger-*` either; `danger-*` stays on the container.

The element is a stateless template function, so it cannot hold a "retry in flight" flag;
`actionPending` is threaded back in by the caller on every render, like the `slider` and `date-picker`
controlled idiom, and passed to `button()`'s `loading`.

`aria-disabled` is used rather than native `disabled`, following the package's disabled contract
(as in the radio-group, toggle-group and accordion items): a control that must stay perceivable and
keep focus uses `aria-disabled`, while native `disabled` is for controls that leave the tab order and
the accessibility tree. A user who tabbed to Retry and pressed it must not have focus thrown to
`<body>`, and the busy state must stay announceable. `button()`'s `loading` blocks the `@click`
binding itself, preventing duplicate activation without a `disabled` race or a debounce.

Entering `pending` adds only an `aria-hidden` spinner and keeps the label text node in the DOM (at
`opacity-0`, from `button()`'s no-layout-shift design). A live region's `aria-relevant` defaults to
`"additions text"`, so attribute changes and an `aria-hidden` addition do not re-trigger the
`role="alert"` announcement: the message is spoken once and retries leave it silent. Changing the label to
"Retrying…" would be a text change inside the alert and would re-announce the whole region, which is
why the label must stay constant.

## Secret fields and the browser's session files

A browser keeps the value of a secret field in two ways that `setFormValue(value, null)` does not turn off.
Chromium saves the native control inside the element and fills it in again, without an event, before
`pageshow`. Chromium and Firefox write the submission value to the profile's session files.

The first is answered in `pageShown()`, where a text element writes its own text over the browser's.
It does so for every text field and not only for a secret one: Chromium matches controls without a name by
their order, so the text of a revealed password can come back in the field after it.

The second needs `autocomplete="off"` on the owning form, which belongs to the page.
`sb-declarative-form` sets it on its own form. What that does to card and code autofill comes from these
sources and was not tried with a real saved card or a code from a text message:

- **HTML.** The token of the control decides. The form's `off` applies to a control without the attribute
  ([autofill processing model](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#autofill-processing-model)).
- **Chromium.** It announced in 2014 that it ignores `off` for address and card autofill
  ([WHATWG list](https://lists.w3.org/Archives/Public/public-whatwg-archive/2014Nov/0089.html)), and it
  neither saves nor restores the controls of a form with `off`
  ([source](https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/core/html/forms/html_form_control_element_with_state.cc)).
- **Safari.** It ignores `autocomplete="off"`
  ([Safari autofill](https://developer.apple.com/documentation/safari-developer-tools/autofill)), and
  recognises a one-time code by the token of the control
  ([password autofill](https://developer.apple.com/documentation/security/enabling-password-autofill-on-an-html-input-element)).
- **Firefox.** Card autofill reads the token of the control first
  ([source](https://github.com/mozilla-firefox/firefox/blob/main/toolkit/components/formautofill/shared/FormAutofillHeuristics.sys.mjs)).

## file-input.ts

The native input does most of the work and holds the files in both forms. A script can write its `files`
from a `DataTransfer` in all three engines, which is how a file is removed or a dropped one is added.
`required`, a reset and the submission follow by themselves. The attribute form submits through
`ElementInternals` like every other field, from the same list.

**Only the button of the native input is drawn.** Beside it the browser writes the name of the file as it
is, and `exe<U+202E>gnp.txt` reads there as if it ended in `.png`. The text cannot be selected by CSS, so the
input has the font size 0 and its button a size of its own. The list below says the same with signs for such
characters. An input drawn as invisible over a button of ours could take its text from the catalog, but the
authored form could not look the same, and the focus ring would sit on another element than the focused one
(see `otp-input.ts`).

**An authored input refers to the label around it.** VoiceOver with Safari does not say the name of a file
input inside its `<label>`, in plain HTML either: it reads the text beside the button as the title and
leaves out the name (#1034). It says a name from `aria-labelledby`, but only while there is no such text. So
for such an input the element adds `aria-labelledby`, and its button takes the whole width of the input, which
leaves WebKit no room for the text. VoiceOver then says no "no file selected" on this field, and the list
below names the files. An input with its label beside it, authored or rendered, is left alone: VoiceOver says
its name.

**A second choice adds to the list.** The browser replaces the files. With a list and Remove buttons that
loses files without a word, and only a user who can drag would be able to collect files from two folders.

**A file that breaks a limit stays in the list.** The browser puts it into an authored input before a script
runs, and `accept` only filters the dialog. Taking it out again would change the author's input for an
error the user has not read yet. So the file stays with its message, the field is invalid through
`setCustomValidity()`, and the user removes it. The type of a file the browser does not know is empty. That
is no reason to refuse it against a list of MIME types, or a `.heic` photo could not be chosen on a system
without that type.

**States come from a `Map`.** The application has the uploads, and a `File` is the one
key both sides share: it stays the same object while other files come and go. A state that changes is a new
`Map`, so the element sees the change as for any other property.

**What the browser chooses again after Back** (Playwright's builds, files on disk):

| Input                | Chromium | Firefox | WebKit |
| -------------------- | -------- | ------- | ------ |
| the author's         | yes      | yes     | yes    |
| rendered by a script | yes      | no      | no     |

Chromium does it at `pageshow`, the others while they parse the page, and no event tells of it.
`file-input.browser.test.ts` holds this table.

## otp-input.ts

The usual multi-box OTP is N separate `<input maxlength="1">` elements. It is not used here, for three
reasons:

1. A screen reader announces N unlabelled fields for what is one value: six Tab stops, and the user
   assembles the code from six announcements. "Digit 3 of 6" labels are a band-aid.
2. `autocomplete="one-time-code"`, which lets mobile systems offer SMS code autofill, is specified for
   a single field. Split across six inputs, iOS and Android autofill and password-manager code fill
   have no single field to target, so autofill breaks rather than degrades.
3. Auto-advance across N inputs needs imperative focus moves on every keystroke: focus movement the
   user did not ask for, which disorients screen-reader and switch-access users, and a bug in that
   wiring (a stuck keystroke, a race on fast paste) traps focus on one box.

The chosen shape is the one shadcn's `input-otp` library uses: one real `<input>` holds the value,
and the boxes are a presentational readout drawn under it.

The real input cannot be `opacity-0`: opacity hides everything an element paints, including its own
focus ring, and a rendered focus-indicator check reads the indicator on the element
that holds focus; a sibling's indicator does not count (no automated check in this repository does so). The same SC 2.4.7
argument is why `input.ts`'s
`inputGroupWrapperBase` keeps its ring on the `<input>`: a `focus-within:` ring on another element
measures as no indicator on the focused control. So the input's own paint is made transparent piece
by piece, and box-shadow is unaffected by a transparent colour, background or border, so the
`input.ts` ring still renders around the whole box row. Forced colors replaces the transparent text
colour in Chromium, so the input also sets `forced-color-adjust: none` and draws its focus outline in
`Highlight`. The per-box "active" outline stands in for
the caret and selection the transparent paint hides: it marks the box the next character lands in, or
every selected box.

This split is why paste, auto-advance and Backspace need no code: a paste or SMS autofill sets one
`.value`, and the native caret moves forward on typing and back on Backspace. The active-box highlight
reads the input's `selectionStart` and `selectionEnd` on `selectionchange` (clamped to the last box
once full) and is not a second source of truth.

`composeDescribedBy` is the shared helper rather than `input.ts` itself; `textarea.ts`'s header
explains why. The README describes [the value and `length`](./README.md#otp-input-the-value-and-length).

The element has no authored form. The boxes are drawn under the field in one positioned wrapper, which
would mean moving the author's node.

## forms/declarative-form.ts

The form is the one element of the package on `FormAssociatedElement`, which has the draft, the errors and
the commit. Its options come from `declaredOptions()`, which adds a declaration to a base class of its own;
`declaredElement()` would be a second base class with a render loop of its own. The base still renders at
once when the user edits; only written options wait for the end of the task, because `fields` and
`initialValues` belong together and arrive one by one.

`draft-change` leaves out what code wrote, as `input` does on a control. Unlike `input` it reports a reset
and a restore: a host that shows or hides fields by the draft has no other way to follow them.

## item.ts

A reusable row should stack in a narrow sidebar at a wide viewport and go horizontal in a full-width
area at a narrow viewport, which a viewport media query cannot express
(`design-system-authoring.md` §2.4). The row therefore keys off `@container`. A container query never
applies to the container that declares it (observed in Chromium and consistent with the CSSWG model,
where queries apply to descendants), so the root carries `itemContainerClass` and a child carries
`itemRowClass`. `48rem` equals Tailwind's `md:` threshold (768px), measured against the row's own box;
it is the `@sb-lg:` variant, the `--container-sb-lg` token.
The consequence is that the override contract's `class` reaches the root box but not the row's shape,
as `pagination.ts`'s `@sb-sm:` list item classes are not reachable through its `class` either.

`container-type: inline-size` is widely believed to create a containing block for `position: fixed`
descendants (the original CSS Containment Level 1 text, still repeated in some docs), which would
matter because `AnchorController` positions menus, tooltips and popovers with `position: fixed`. It
does not: in a Chromium scroll-offset test an explicit `contain: layout` ancestor captures a fixed
descendant and a `container-type: inline-size` ancestor alone does not, and the CSSWG resolved that
`container-type` creates only an independent formatting context, as Chrome, Firefox and Safari ship
it (https://github.com/mdn/content/issues/43405). An overlay opened from Item's `actions` is therefore
not shifted or clipped; the gallery's "item" section has a regression test.

Item is layout only. Border, background, padding and tone are surface concerns `card()` owns; a row
can sit in a separate surface or be the outermost node and add its own padding or hover background
through `class`. A primitive owning both the surface and the row shape would force every consumer into
one shape.

The root is a `<div>`, so it adds no list semantics to a parent that is not a list. A
caller that builds a list supplies the `<li>`, the same "caller supplies the outer element" contract
`card()` has. Item renders no heading because it repeats per row, where a fixed level is likely to
clash with the page outline; see the README's
[Headings in `emptyState` and `item`](./README.md#headings-in-emptystate-and-item). Text renders in
Item's own title and description elements; a template or element renders as given, while Item still owns
the icon box, the leading flex, the `min-w-0` text stack, the row flex and the actions wrapper.

With no tone and no state carried by colour, `TONE_FORCED_COLORS_CLASS` has nothing to distinguish.
lit-html has no attribute spread, so Item accepts only the typed `class` and `testId` passthroughs,
as `card.ts` does.

## menu.ts

`menu.ts`, `context-menu.ts` and `menubar.ts` in `@statebloom/view` render
nothing and emit no classes: every part is markup the consumer writes. They share `menu-tree.ts`
for the keyboard model, submenus, the roving highlight and the disabled-item guard, and they write the same
attributes on the same kinds of node, so their popups and items cannot look different without a
reason, and none was found. One module covers all three, with one function per part that opens the
menu (a dropdown button, a right-click target area, a menubar and its items) and one shared function
each for the popup, the item, the separator and the group label. Three modules would have repeated
the popup and item strings three times and let them drift apart.

Consumers author the parts as ordinary nodes, so the hooks are attributes (ADR-0008):
`data-state="open"` or `"closed"` on a dropdown trigger, a menubar item and a submenu-owning item,
`data-submenu` on an item that owns a submenu, the same `data-state` on a context-menu target, and
`data-highlighted` on the roving item. Disabled is `aria-disabled="true"`, one of the few ARIA
attributes ADR-0008 §9 allows as a hook: the consumer writes it and the elements read it to refuse
activation, so the look cannot disagree with the behaviour; there is no other disabled hook on these
nodes. The menubar item does not use
`data-highlighted`: the menubar keeps it on exactly one top-level item at all times, as the roving
tab stop, so styling it would show one item as active in a closed menubar. The menubar item uses
`data-state` for its open look instead.

The highlighted item holds focus, so it takes the accent tint (the combobox option's colours) and
no separate focus ring. The tint is a soft fill, at most 1.4:1 against the popup's surface, so the
item also has a one-pixel inset outline in `--sb-focus-ring`, which has at least 3:1 in every theme
(WCAG 1.4.11). A darker tint was the alternative; it would have changed the text contrast on it.
Under forced colors the tint is replaced, so a highlighted item, and an open menubar item, get a
two-pixel inset `Highlight` outline: a non-colour change. Disabled items use muted
text, a neutral tint when highlighted, and `GrayText` plus `line-through` under forced colors, as in
`segmented-control.ts`. The dropdown trigger is `button.ts`'s small outline button with a chevron
drawn by `::after`, as in `accordion.ts`, rotated from down to up while open; a submenu-owning item
gets a chevron pointing to the inline end, mirrored under `rtl`. The context-menu target is a dashed
area whose border turns solid while the menu is open, which also survives forced colors. Its hook is
`data-state="open"`, which the element writes whatever role the target keeps; a row, for example,
may not carry `aria-expanded`.

The popup sets no `display`. The elements show and hide it through the Popover API and the `hidden`
attribute, and a `display` utility would override both and leave a closed menu visible. Its `m-0`
matches the margin `AnchorController` writes. The popup and item set their own size, weight and
colour, so a menu looks the same wherever it is placed. The `<button>` parts set `bg-transparent`,
`border-0` and the font family explicitly because the island stylesheet has no reset. The family is
written `font-[family-name:inherit]`: `cn` reads a bare `font-[inherit]` as a font weight and would
drop the outline button's `font-medium`.

The elements have no checkbox or radio items of their own, so the module has no classes for those.
A submenu needs none of its own: its popup takes `menuContentClass()` and its owner
`menuItemClass()`.

## number-input.ts

**A text field and not `type="number"`.** Typed into a page in German, with Playwright's builds:

| Typed                                 | Chromium      | Firefox    | WebKit                                     |
| ------------------------------------- | ------------- | ---------- | ------------------------------------------ |
| `1,5`                                 | 15, valid     | 1.5        | 15, valid (1.5 with the browser in German) |
| `1.234,5`                             | 1.2345, valid | refused    | 1.2345, valid                              |
| `١٫٥`                                 | nothing       | 1.5        | nothing                                    |
| the wheel over the focused field at 5 | 4, no scroll  | 5, scrolls | 5, scrolls                                 |

The language of the page plays no part, and the field cannot show a format. So there is no authored form.
`sb-input` takes an author's own `<input type="number">`, and its docs warn.

**A wrong number is worse than a refusal.** The parser compares the separators with where `Intl.NumberFormat`
puts them, and refuses the rest. That also refuses texts most people would read alike, such as `1.234` in
Spanish: the locale writes `1234`, so the point can be the decimal point of someone used to English. The
message shows a number in the right writing. A second refusal guards the digits: `9007199254740993` would
become another number.

**A format never hides the number.** `format()` reads its own text back. If that gives another number, because
of rounding, a short form or a hidden sign, the field shows the full number. The user sees what is submitted.

**No group separators while the user is in the field.** Reading is strict, so deleting a digit of `1,234` would
leave `1,23`, which is refused. The separators go when the field gets the focus and come back when it is left.
With the mouse they go when the button is let go: the browser focuses the field first and then places the
caret by the text it shows. The selection moves to the same digits. A double click selects the whole text by
script, because Firefox ends a word at the decimal separator.

**`aria-valuetext` is always written.** Without it VoiceOver reads a spinbutton as the percentage its
number is of the range between the limits, and gives a field without a number one too. It holds the
formatted number, else the text that is no number, else a no-break space, since an empty attribute counts as
none. NVDA reads the text of an editable field, so it does not say the number twice.

**While a text is not a number `value` is `null`,** as `value` is empty in a native field. Keeping the last number
would submit one that is nowhere on the screen when the form has `novalidate`.

**The message waits for a press to end.** Leaving the field shows it, and that moves the submit button below. A
press on that button takes the focus first, so its click would miss. `FormAssociatedElement` waits in the same
way for its own errors.

**Home and End edit the text.** The APG's spinbutton pattern gives them to the minimum and the maximum, and also
says not to take keys that edit text. Native fields leave them alone.

**The step buttons** are out of the Tab order, as in the APG's example, and `aria-disabled` at a limit: a screen
reader can put its focus on one, and a native `disabled` would drop it. They are `<button>`s with
`buttonClass()`, because `button()` takes neither `tabindex` nor `aria-disabled`. Their signs are text, so no
icon has to be registered.

**Direction.** The field has `dir="ltr"`, since digits run from left to right in every script, and a rule for
right-to-left pages puts the text at their start. `Intl` adds direction marks to Arabic and Persian numbers,
which would move the minus sign to the end there, so they are left out.

## pagination.ts

Pagination is a template function: its render is a pure function of `page`, `pageCount` and
`siblingCount`, and it has no interactive state of its own, unlike `input`, `slider`, `switch` or
`checkbox`. Page changes go out through `onPageChange`, and the caller renders the new page.
`<sb-pagination>` works from HTML alone, where no caller renders again: it sets its own `page` and
then fires `page-change`. A write of `page` always applies, as with every option the user can change
(ADR-0041 §3).

Every button uses `buttonClass`, so the tone, variant and size matrix and the override contract stay
in one place. The `button()` template cannot be used because the current page needs
`aria-current="page"`, which its options do not expose. The primitive writes that attribute itself, so
the styling hook beside it is `data-current` (ADR-0008 §9).
Under forced colors the current page's filled (`primary`) button has a border like the `outline`
pages beside it, so it takes a 2px `Highlight` one. Both are drawn over the button and take no space.

Previous and Next at the first or last page carry `aria-disabled="true"` and no click binding rather
than the native `disabled`. A native `disabled` button loses focus, so a keyboard user who pages to the
end with Next would land on `<body>` and have to find the control again (SC 2.4.3). `aria-disabled` keeps
the button focusable and announced as unavailable; `button({ loading })` makes the same choice, and the
fade and pointer treatment of `disabled:` is repeated for `data-[disabled]:` in the primitive, which
writes `data-disabled` beside `aria-disabled`. The page
buttons are keyed by page number with `keyedRepeat`, so when the numbered window shifts the button the
user pressed is the same element and keeps focus. The ellipses are keyed by the page they follow.

Native buttons give Tab, Enter, Space and `:focus-visible`, and one Tab stop per button is the right
pattern for pagination, unlike a tablist, which is a single roving stop.

Previous and Next are text labels so the primitive needs no chevron from the host's icon catalog and
no inline SVG, which the design-token guardrail bans in this package. Default copy follows the
non-coercive language of `the project taxonomy`: neutral descriptions such as "Previous
page" or "Page 3", never urgency. Every label is overridable because this is a framework-neutral
package.

At a 320px viewport a page range plus Previous and Next would overflow (SC 1.4.10). Primitives use
container queries (`design-system-authoring.md` §2.4), so pagination
behaves the same in a narrow sidebar as in a narrow viewport. The `<nav>` is `flex w-full`, so its
width is the space the caller gives it, and `@container` makes it the query container. Both the
numbered range and a compact "Page N of M" item are always rendered, and container-query variants
hide one with `display: none`. `visibility: hidden` is not used because `display: none` also removes
the hidden group from the accessibility tree, so what is announced always matches what can be
operated.

**Links the author wrote.** The element styles them from classes on its tag, as `side-nav.ts` does, because a
host owns the `class` of its links and may write it at any render. The look is that of the buttons. The compact
label has no place here: it would have to hide the author's links. The list wraps, which also meets SC 1.4.10.
`aria-current` is the host's statement of the page, and the element only repeats it as `data-current`
(ADR-0008 §9).

## popover.ts

`popover.ts` in `@statebloom/view` renders nothing and emits no classes: the trigger button
and the panel are markup the consumer writes. So this module follows `radio-card.ts` and `menu.ts`,
one class function per part, with no option on the element and no change to it. The toaster, by
contrast, renders and classes every part of its toasts itself, so it gets no module.

The trigger is `button.ts`'s small outline button, the same base as `menu.ts`'s dropdown trigger,
because a popover trigger is an ordinary button that happens to own a panel. It has no chevron: a
popover is not a list of choices, and a trigger such as "Share" or "Filters" reads as a button. The
hook for its open look is `data-state="open"`, which the element writes; the trigger is a
consumer-authored node, so there is no custom state (ADR-0008). While open it keeps the muted
surface, so a pointer user sees which button the panel belongs to after focus has moved into the
panel. Under forced colors that background is replaced, so an open trigger also gets an inset
`Highlight` outline, as `menu.ts`'s menubar item does.

The panel copies the package's other popups (`menu.ts`, `select.ts`, `date-picker.ts`'s calendar):
surface, border, `rounded-control` and `shadow-overlay`, with `p-4` because a popover holds prose and
controls rather than a list of rows. `w-72` (the calendar's width) gives text a predictable measure;
`max-w-[calc(100vw-2rem)]` keeps it inside a 320 CSS px viewport. It has no `display` utility,
because the element hides it with `hidden` and the Popover API and a display utility would override
both, and `m-0` matches the margin `AnchorController` writes. The border survives forced colors, so
the panel keeps its edge when the shadow is dropped. There is no class for a title or a close button:
what goes inside is the consumer's, and the element has no close hook to style.

## radio-card.ts

`radio-group.ts` ships no CSS by design: a consumer of the bare primitive writes the equivalent rules
against its own tokens. `checkbox.ts` can have a card `layout` field because `CheckboxElement` owns
its `template()`. `RadioGroupElement` and `RadioElement` own no template: as `CompoundHostElement`s
they render nothing, and the light-DOM children are the view, styled by author-supplied `class`. There
is no configuration object to add a field to, and a variant on the primitive would mean shipping
default classes. So this module ships pure class-string functions, the same shape as `cardClass()`,
and a consumer opts in per element with `class="${radioCardClass()}"`. `radio-group.ts` has no card
branch, so its default rendering cannot diverge.

`<sb-radio>` itself carries `role="radio"`, the roving `tabindex` and the click handler, so a radio
card needs no nesting, unlike the checkbox card, which nests a `<button>` in a `<label>`. The card's
padding and `w-full` are the element's own, `focus-visible:` applies directly, and
`has-[:focus-visible]:` is not needed. The module only reads the primitive's state as selectors and
leaves its ARIA wiring and custom states untouched. The state lives in `ElementInternals.states`,
where a consumer cannot forge it.

The checked card's edge is 2px where the others have 1px: the accent border plus `inset-ring`. In
`dark-high-contrast` the accent and plain borders differ by less than 3:1, and `font-medium` may not
show in a fallback font, so the thickness is what tells the card apart without colour (SC 1.4.1). A
ring rather than a wider border keeps the content in place when the choice moves, and it composes
with the focus ring, which is another `box-shadow` layer.

Under forced colors the checked background and accent border are overridden and box shadows are
dropped, so `border-2` plus the `Highlight` keyword mark the checked card, as the gallery's plain
radio-group cards and the checkbox card do. Disabled cards use muted text rather than opacity, which would be a contrast
problem, and a dashed border, because muted text alone is close to that of an enabled card in most themes; `RadioElement` renders its own text, so there is no sibling to fade.

The Root is a grid of `repeat(auto-fit, minmax(max(12rem, half), 1fr))`: at most two columns, one
below about `26rem` of room, so cards stack instead of squeezing at 320px. It is intrinsic rather than
a container query because the group element is the class target, and a container query never matches
its own container.

Tailwind v4 generates a utility only for a theme key that exists. The accent tokens are
`accent-soft`, `accent-strong`, `accent-soft-border`, `accent-soft-text` and `accent-contrast`, with no
plain `accent`, so `border-accent` would compile to nothing.

## resizable.ts

`resizable.ts` in `@statebloom/view` writes only structural inline style (flex layout, pane sizes,
the handle's 24 CSS-px floor, cursor, `touch-action`) and leaves colour and the forced-colors channel
to the caller, so this module supplies the look as class strings, in the shape of `radio-card.ts`.
The hooks are `:state(horizontal)` on the host, and the attributes the element writes:
`data-orientation` and `data-dragging` on the handle, and `data-disabled` on a step button at its
bound. A consumer could forge the handle's attributes, but
doing so changes only the look; the element reads its orientation from the `orientation` attribute
and its drag state from its own fields.

Nothing here sets `display`, `flex-direction` or a pane's flex sizing, because the element's inline
style would override it. That includes the handle's `flex-grow: 0`, which is why the gutter is a grid
rather than a flex box: in a flex gutter the handle could not grow along the split. The grid puts
the handle in a `minmax(0, 1fr)` track and the step buttons in `auto` tracks after it, in a column
for side-by-side panes and a row for stacked panes. The gutter reads the orientation as
`:state(horizontal) > &`, a child combinator from its own host, so a nested splitter of the
other orientation inside a pane does not change it.

The divider is a line drawn by the handle's `::before`, centred with zero size and auto margins and
given its thickness by a border. A border, unlike a background, stays visible under forced colors,
where it takes the forced text colour. At rest the line is `--sb-border-control`, which has 3:1 against
the gutter. Under the pointer the handle takes the accent tint, where that colour drops below 3:1 in
some themes, so the line turns `--sb-accent-strong` there. While a drag is in progress the line doubles
in width (a non-colour change) and turns `--sb-accent-strong`, or `Highlight` under forced colors. The
handle and each step button take focus and carry a `focus-visible:` ring without offset, so the ring stays
inside the gutter's padding. Both repeat the `target-size.ts` floor as a class, beside the floor the
element writes inline, so it holds whatever happens to the inline style.

The step buttons the element generates when the consumer writes none are native buttons with no
class passthrough, and they keep the user agent's look; `resizableStepClass()` styles buttons the
consumer writes. Panes scroll (`overflow-auto`) rather than clip, so content larger than a pane at its
current size stays reachable. The element makes a pane a Tab stop while it scrolls, so
`resizablePaneClass()` has a focus ring, inset because the host's edge and the gutter sit against the
pane. Stacked panes size as a percentage of the host's height, so
`resizableClass()` gives the host `h-64` in that orientation only; side-by-side panes size from its
width and need no height.

## segmented-control.ts

`toggle-group.ts`'s header notes that a group without `multiple` behaves like a radio group except that it is
deselectable: pressing the pressed toggle clears it to `null`. That is a segmented control's
semantics, so there is no behaviour to add, and the module applies `radio-card.ts`'s reasoning to a
different headless primitive: `ToggleGroupElement` and `ToggleElement` render nothing, the primitive
ships no CSS, and the look is two class-string functions applied through `class`, as the gallery
does for the plain toggle-group style.

The state surface differs from the radio card's. `ToggleElement` exposes `:state(on)` and
`aria-pressed` rather than `:state(checked)` and `aria-checked`. A `CSSStateSet` is presence-only, so
"off" is the base rule; a `state-off` name would allow both names to be absent at once.
`:state(disabled)` has the same shape as in `radio-group.ts`.

`<sb-toggle>` carries `role="button"`, the roving `tabindex` (owned by the Root when grouped) and its
own click and keyboard handling, so like `<sb-radio>` a segment needs no nesting.

The palette is the one a tab strip usually has, not `radio-card.ts`'s: a segmented control is a muted
track with a raised active pill, while a radio card is a full-bleed outlined card. `tabs.ts` supplies no
palette, because it renders no classes of its own. The `--sb-surface-muted` track with a `--sb-surface` pill is covered by the axe run of the
`segmented-control` gallery section in `pnpm check:gallery`, in all eight themes, while an
accent-soft pill on the muted track is unverified. That rendered run checks contrast; unit tests
do not cover it.

The fill of the pill is only 1.04:1 to 1.15:1 against the track, and a fallback font may have no heavier
weight. So the pressed segment also has a line of `--sb-border-control` inside its edge, the token that has at
least 3:1 against every surface in every theme (WCAG 1.4.11). `segmented-control.contrast.test.ts` measures it
in all eight. It is an inset shadow and not a border, so pressing a segment moves nothing, and the focus ring
does not replace it.

Under forced colors the background swap and the line disappear. `state-on:font-semibold` applies
unconditionally, since it also helps low-vision users who keep their own colours (as `radio-card.ts`'s
`state-checked:font-medium` does), and `forced-colors:state-on:border-2` with the `Highlight` keyword
is the forced-colors-only channel, as in `tone-forced-colors.ts`.

Disabled needs two channels. Muted text replaces opacity, which would be a contrast problem. Under
forced colors `GrayText` alone is not enough: the rendered forced-colors sweep compares a disabled
segment against an enabled one across border, outline, text decoration, font weight and colour, and
finds them identical, because `GrayText` does not resolve to a distinct value under emulation. So
`forced-colors:state-disabled:line-through` is added, as `date-picker.ts` does for its day cells
(plain template cells, which cannot carry a custom state). A text decoration is never colour-adjusted,
so it survives the palette swap.

The `26rem` two-column threshold that `data-list.ts`, `pagination.ts` and `radio-card.ts` share has no
use here: a segmented control is one row of short peer labels with no one-column fallback. The Root
uses `flex-wrap` so segments wrap to a second line rather than clip or scroll, and items omit
`tabs.ts`'s `whitespace-nowrap` so one long label wraps inside its own pill.

## select.ts

The compound Select in `@statebloom/view/overlays` owns behaviour, ARIA and positioning and renders
nothing: its four parts are elements the consumer writes, and their look comes from `class`. So this
module follows `radio-card.ts` and `accordion.ts`, one class function per part, with no option on the
primitive and no change to it. The overlay elements that render their own markup (`sb-combobox`,
`sb-command`) already carry utility classes and get no module here.

The trigger is the field the user reads and tabs to, so it copies `<sb-input>`'s field: the
`border-control` border, `rounded-control`, the surface, `text-sm` and the `focus-ring` ring. Its
height is the minimum of `control-size.ts`, as the input's is: a multiple select writes every selected
label into the trigger, and a fixed height would clip a wrapped list. The content is a popup and copies the
package's other popups (`date-picker.ts`'s panel, the combobox listbox): surface, border,
`rounded-control` and `shadow-overlay`. It has no `display` utility because the Root hides it with the
`hidden` attribute, which a display utility would override.

The states come from two channels, chosen by what the element exposes. The trigger sets
`:state(open)`, `:state(placeholder)` and `:state(disabled)`, the content `:state(open)`, and an item
`:state(selected)` and `:state(disabled)`; all are declared in `variants.css`. The highlighted option
is the Root's roving highlight projected onto one item as the `data-highlighted` attribute, the same
seam the menu, combobox and command rows use, so it is styled `data-[highlighted]:`. A placeholder is
soft text; on a disabled trigger the muted colour wins, because `variants.css` declares
`state-placeholder` before `state-disabled`.

Open is shown two ways: the trigger keeps the focus ring while the list is open, so a pointer user
sees which field the list belongs to, and a chevron drawn by the trigger's `::after` turns from down
to up, as in `accordion.ts`. A selected item shows a check mark drawn by its `::before` from a right
and a bottom border, rotated 45 degrees. Every row keeps the empty box so labels line up, and only a
selected row gets the borders, so forced colors, which can make a transparent border visible, have
nothing to show on the others. Both marks are shape changes with empty `content`, so they survive
forced colors and add nothing to the accessible name. Under forced colors the highlighted row's
background is replaced, so it gets a `Highlight` outline inside its box; in the other modes it has the
thin `--sb-focus-ring` outline of a menu item, for the reason given under "menu.ts".

Disabled is muted text, never opacity. Under forced colors a disabled item adds `GrayText` and
`line-through`, as `segmented-control.ts` does; a disabled trigger adds `GrayText` and a dashed
border instead, because a struck-through value reads as a removed value. Items keep the block floor
from `target-size.ts`. Only the chevron's `rotate` and `translate` transition, and
`motion-reduce:after:transition-none` removes that.

## side-nav.ts

**`data-current` beside `aria-current`.** The application writes `aria-current="page"`, and the element
copies it, because ARIA is no styling hook here (ADR-0008 §9). One `MutationObserver` follows it, so a router
only sets the attribute.

**The bar is a border on the current link alone.** A transparent border on the others would keep the text
aligned, but forced colors draw a transparent border as a visible one. The current link has less padding
instead.

**Groups are `<details>`.** They work before and without scripts, and a search in the page can open them. The
element opens the groups around a link when it becomes the current one. It closes none, and leaves a group the
user closed as it is.

## slider.ts

The slider is a custom element because it holds real state: the value and a drag (D2). It carries no
domain concept.

It renders a custom ARIA slider and also styles an `<input type="range">` the author wrote. The rendered
one has the range mode, the marks and the ADR-0008 `data-*` seam (such as `data-dragging`) that a
consumer needs to style thumb and track, none of which a native range input can have. The authored one
works before scripts load. It keeps the browser's own track and thumb and only takes the accent color,
the ring and the height of the smallest target: Chromium and WebKit have no selector for the filled part of the track, and a
drawn track without a fill would say less than the browser's.

Range mode follows the APG multi-thumb reading: each thumb's movement is clamped to the other thumb's
value, and that bound is also reflected in the moving thumb's own `aria-valuemin`/`aria-valuemax`
rather than leaving them at the global range. The APG example does the same, and it is what makes Home
and End on the lower thumb go to the upper thumb's value, which makes sense mechanically and to
assistive technology. `largeStep` defaults to `step * 10`, as in Base UI.

The two thumbs are named apart, as the APG example does: `lowerLabel` and `upperLabel` (default
`Minimum` and `Maximum`, from the message catalog) follow the slider's own name,
giving "Price Minimum" and "Price Maximum". With a name from `label` or `labelledby`, a thumb is
`aria-labelledby="<name id> <own id>"` with its own `aria-label` set to the thumb label, so the visible
label stays the source of the first half. With an outside `<label>` that has no id the two are joined in
each thumb's `aria-label`. `valueText` takes `(value, index)`, and its string form is not used for a
range: one fixed string would be announced on both thumbs.

All parts of the geometry have to mirror together under right-to-left
(`design-system-authoring.md` §5j). Positions use the logical `inset-inline-start`, so the markup is
identical in both directions (`slider.rtl.test.ts` compares the rendered HTML).
`clientX` is a physical coordinate, so the pointer math is the one place a direction read is
unavoidable. `ArrowRight` means "toward the visual right", the minimum under RTL, so the horizontal
pair inverts, while the block-axis arrows and Home/End (reading order) do not. Centring is the easily
missed part: `translate` has no logical form, so `-translate-x-1/2` is paired with
an RTL `translate-x-1/2`. A logical negative margin would work for the fixed-size thumb and mark
but not for a mark label, whose width is its text and whose percentage margins resolve against the
containing block; one mechanism for all three is simpler. The variant keys on `dir` ancestors
(§5j rule 7): `:dir()` does not survive an older CSS target, and Tailwind's `rtl:` matches any
`[dir=rtl]` ancestor, flipping the sign inside a `dir="ltr"` island and pushing every centred box off
its value.
A `dir` option would let a consumer fork the direction posture, so there is none.

Pressing the track jumps to that value and captures the pointer for dragging, as the native range
input does; in range mode the thumb nearest in value moves, per the APG multi-thumb example.

Touch: `preventDefault()` on `pointerdown` does not stop a browser from claiming a touch as a pan, which
fires `pointercancel` and ends the drag, so the track sets `touch-action: pan-y`. A drag along the track
stays the slider's, and a vertical swipe that starts on it still scrolls the page; `touch-none` would
trap a finger on every slider in a long form. The thumbs are children of the track and share its
`touch-action`. Each thumb is 24px square (SC 2.5.8), also with a
coarse pointer: a 44px thumb would hide the ends of the track and the other thumb of a range. The 8px
track has a transparent `::before` band as high as `--sb-target-min`, so a press above or below the
visible bar still counts as a press on the track. The track keeps its own pointer
handlers, so the band needs no extra wiring.

`data-dragging` exists because no CSS pseudo-class reports a drag. `data-disabled` mirrors
`aria-disabled` because a `div` has no native `disabled` or `:disabled` for Tailwind's `disabled:` to
key off, the same dual channel as `input.ts`'s `aria-invalid`/`data-invalid`. There is no
`data-focused`: the thumb is focusable, so `:focus-visible` already covers it.

Marks are decorative: the slider's `aria-value*` conveys position, and the pointer handling must not
treat ticks as hit targets.

## switch.ts

The switch is a custom element because it holds state and takes part in native form submission like
a checkbox (D2). It has one boolean and no compound parts, so it exposes no sub-part selectors.

A checkbox the author wrote becomes a switch through CSS and `role="switch"` alone. It has no children,
so the thumb is its `::before`, which Chromium, Firefox and WebKit draw once `appearance` is `none`. The
track takes the rendered control's classes with `:checked` in place of `data-state`, because the browser
changes a checkbox without telling the element. Enter does not toggle it: the browser owns its keys.
The transition is only there while the switch's surroundings are hovered or hold focus
(`transition.ts`), so its colors do not fade in from the browser's own when the element first styles it.

The rendered control stores `'on'` or `'off'` as its restorable state and not the submitted value, so a
switch that is on by default and was turned off comes back off.

The OFF track uses `border-control` for its fill and border. The earlier `surface-muted` fill
was 1.04:1 to 1.15:1 against the page, so the control's boundary failed SC 1.4.11; `border-control` is
3.2:1 to 9.7:1 against `app-bg` and `surface` in the light, dark, high-contrast and dark-high-contrast
themes (`tokens.node.test.ts` holds the 3:1 floor), and the surface-coloured thumb reaches the same ratio
against it. The ON track stays the accent. Under forced colors the UA replaces backgrounds and
borders, so the states name system colors: ON is `Highlight` with a `HighlightText` thumb, OFF is
`Canvas` with a `CanvasText` border and thumb (`switch.forced-colors.browser.test.ts`). `progress()`
does the same: a `Highlight` fill on a `Canvas` track with a `CanvasText` outline (an outline, because a
border would take 2px from the 4px `sm` track).

The control is a native `<button>`. `slider.ts` uses a `tabindex` `div` because its drag and
arrow-key model has no native analogue. A button gets `:focus-visible` and pointer activation for
free, and the HTML activation behaviour already turns Enter (keydown) and Space (keyup) into one
`click`. The explicit `@keydown` handler exists for two reasons: jsdom does not synthesize the native
click for script-dispatched key events, so relying on it would be untestable; and calling
`preventDefault()` there stops the browser's own follow-up click (the queued click checks whether
the key event's default was prevented), so real browsers do not toggle twice. A bare `<button>` in a
form defaults to `type="submit"`, hence the explicit `type="button"`.

An unchecked switch's value is `null`, so `internals.setFormValue(null)` leaves it out of
`FormData` entirely rather than submitting an empty string, as a native checkbox does. Unlike
`input.ts`, whose light-DOM `<input name>` is itself a native form control, `<sb-switch>` has no
form-participating descendant: the inner button never submits or carries a name and value. All
participation goes through the host's `ElementInternals`, which is why `name` is on the host.

`data-state` takes two values rather than a bare-presence flag because the state has two values; it
is the idiom `tabs.ts` and the floating primitives use for `open`/`closed`. `disabled` sets the native
attribute (real `:disabled` styling and exclusion from focus and activation) plus `data-disabled`,
because the track and thumb styles key off `data-[state=…]`, and one uniform `data-*` seam spares a
consumer from mixing `disabled:` and `data-[…]` variants. This is `slider.ts`'s dual-channel
reasoning, applied to `disabled` because a `<button>` gets its disabled ARIA semantics from the
native attribute.

A switch has no visible text of its own; the thumb is decorative. `label` names it, or `labelledby`, or
a `<label>` outside the element. A missing name does not stop it from rendering. `<label for>` does not reliably name anything but a native `<input>`,
`<select>` or `<textarea>` (HTML-AAM names a `<button>` from its own subtree), so `aria-labelledby` is
the authoritative channel and `for` is kept only for click-to-activate.

## tabs.ts

Tabs is a custom element because it holds state: which tab has the roving `tabindex="0"` (D2).

Consumers differ on who owns tab-panel content. A panel can be an empty slot whose subtree (a React
tree portaled in after mount) must survive every re-render untouched, lit-html children toggled
with inline `display:none`, or hand-built DOM toggled outside any render pass. A primitive that
rendered panels would have to pick one shape and force the others into it, so `sb-tabs` renders only
the tab strip. The APG examples have the same structure: the `tablist` and its `tabpanel`s are
siblings under a common ancestor.

The APG "Tabs" page says nothing about disabled tabs. The guidance is in the APG "Developing a
Keyboard Interface" page
(https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/#keepdisabled): keep a disabled item
discoverable but skip it in traversal. That is why next and previous skip disabled tabs and Home/End
land on the first and last enabled tab. A disabled tab is never the roving `0`, so it is not Tab
reachable either, matching `RadioElement`, `ToggleElement` and `AccordionTriggerElement` (which
use `aria-disabled` where `sb-tabs` uses native `disabled`). Selection moves DOM focus to the new tab,
because roving tabindex would otherwise strand focus on an element that just became `tabindex="-1"`.

`data-selected` is the ADR-0008 worked example. Unlike `combobox` and `slider`, which ship default
Tailwind classes, tabs ships none: tab strips across consumers have incompatible chrome (sizing,
icons, active and inactive colour pairs), and the shared part is the keyboard and ARIA behaviour.
A consumer puts its active and inactive classes in one `tabClass` keyed off `data-[selected]:…`, the
idiom of `slider.ts`'s `data-[dragging]:…`.

## tooltip.ts

`tooltip.ts` in `@statebloom/view` renders nothing: the trigger and the bubble are markup
the consumer writes. The trigger is the consumer's own control, normally a `button()` or
`buttonClass()` button, so it already has a look, and the module has one function, for the bubble.

The bubble inverts the page's colours: `app-fg` behind `app-bg` text. Its text then has the contrast
of the page's body text in every theme, including the Catppuccin flavors and the high-contrast
theme, without a tooltip-specific token, and a dark bubble on a light page or a light one on a dark
page stands apart without a shadow. Under forced colors the background and text become `Canvas` and
`CanvasText`, which would leave the bubble with no edge, so it carries a one-pixel
`border-transparent`: invisible otherwise, drawn in the forced text colour under forced colors. The
text is `text-xs` with `font-medium` so the small size keeps its weight; `max-w-xs` makes long text
wrap instead of running across the page.

The bubble has no state selector and no `display` utility: the element hides it with `hidden` and
the Popover API while closed, and `m-0` matches the margin `AnchorController` writes. It does not set
`pointer-events-none`, because SC 1.4.13 asks that the pointer can move onto the bubble and the
element keeps it open while the pointer is there. There is no arrow; the element writes
`data-placement` on the bubble, so a consumer who wants one can draw it from that attribute.
