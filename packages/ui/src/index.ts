// @statebloom/ui: the installable styled component layer of generic styled component factories.
//
// It is the styled counterpart to the framework-neutral `@statebloom/view`: the runtime ships the
// element/render/signals/forms machinery with no opinion on appearance; this package ships generic,
// domain-free primitives that emit Tailwind-v4 utility class strings bridged to `@theme` design
// tokens (ADR-0008; guides/design_system_authoring.md). The styling contract is the
// light-DOM, `data-state`/`aria-*`-attribute, `@theme`-bridged-utility model: a consumer themes via
// those tokens (ship `@statebloom/ui/tokens.css`, or provide equivalent `@theme` tokens) and via the
// `class` passthrough, which wins on conflict through `cn` once `@statebloom/ui/merge` is loaded.
//
// No application-domain coupling crosses this boundary: no i18n, no copy policy, no
// signals/experiment/notice domain types. Icon-using primitives (`avatar`, `date-picker`) draw from
// `@statebloom/view`'s icon catalog where the consumer registered one, else glyphs of their own.

// Class-merge helper: `cx` (the runtime's join), plus tailwind-merge once `@statebloom/ui/merge` is loaded.
export { cn, type ClassValue } from './cn.js';

// aria-describedby composition helper, shared by the text-entry primitives.
export { composeDescribedBy } from './aria.js';

// Content/display primitives (function factories → `TemplateResult`), each with an element that
// renders it (`defineBadge()` → `<sb-badge>`) for a page or framework that has no lit-html.
export type { ElementContent } from '@statebloom/view/element';
// The text of this package's elements in the message catalog of `@statebloom/view/messages`.
export type * from './messages.js';
// The text of the components of `@statebloom/view` and `@statebloom/ui`, by group.
export type { MessageCatalog } from './messages.js';
export * from './badge.js';
// The frame of an application: `sb-app-shell` lays out the author's `<header>`, `<nav>` and `<main>`, and
// `sb-side-nav` styles the author's list of links.
export * from './app-shell.js';
export * from './side-nav.js';
// Breadcrumb navigation: an ordered `<nav>`/`<ol>` trail with `aria-current="page"` on the last
// (non-link) crumb. See packages/ui/DESIGN.md, "breadcrumb.ts", for the current-crumb-as-text, separator, RTL,
// and target-size reasoning.
export * from './breadcrumb.js';
export * from './button.js';
export * from './callout.js';
export * from './card.js';
// Key/value definition-list primitive: a semantic `<dl>` with `<dt>`/`<dd>` pairs as direct siblings
// (no wrapping `<div>`, to avoid a `display: contents` requirement; see `data-list.ts`'s file
// header) and a container-query two-column reflow. No `tone` axis: it is pure structure, like
// `item.ts`.
export * from './data-list.js';
export * from './empty-state.js';
export * from './error-state.js';
// List-row primitive.
export * from './item.js';
export * from './pagination.js';
export * from './progress.js';
// Sync feedback for a data store: every write that did not go through, with Retry and
// Discard (`rejectNotice`), every write that lost against a newer version (`conflictNotice`), and the
// one-line offline/saving/retrying state (`syncStatus`). They take plain data and callbacks, so they need
// no `@statebloom/store` import; see their file headers.
export * from './conflict-notice.js';
export * from './reject-notice.js';
export * from './sync-status.js';
export * from './skeleton.js';
export * from './sparkline.js';
export * from './spinner.js';

// Interactive primitives (owned custom elements + their option types).
export * from './avatar.js';
export * from './checkbox.js';
export * from './checkbox-group.js';
// `radioCardClass()`/`radioGroupCardClass()`: pure class-string functions that compose
// `@statebloom/view`'s headless `radio-group.js` into a card-styled visual variant without any
// change to that primitive (it ships no CSS by design; see `radio-card.ts`'s file header for why it
// has no primitive attribute).
export * from './radio-card.js';
// `segmentedControlClass()`/`segmentedItemClass()`: pure class-string functions that compose
// `@statebloom/view`'s headless `toggle-group.js` (one pressed toggle) into a Segmented Control visual
// variant without any change to that primitive (without `multiple` it is deselectable, which is
// the segmented-control behavior; see `segmented-control.ts`'s file header).
export * from './segmented-control.js';
// `accordionClass()` and its part functions: pure class-string functions for `@statebloom/view`'s
// headless `accordion.js` (bordered item list, chevron drawn by the trigger's own `::after`) without
// any change to that primitive; see `accordion.ts`'s file header.
export * from './accordion.js';
// `resizableClass()` and its part functions: pure class-string functions for `@statebloom/view`'s
// headless `resizable.js` split pane, keyed off what it writes (`:state(horizontal)`,
// `aria-orientation`, `data-dragging`); see `resizable.ts`'s file header.
export * from './resizable.js';
// `selectClass()` and its part functions: pure class-string functions for `@statebloom/view`'s
// headless compound `overlays/select.js` (an input-like trigger, a popup listbox, items with a
// drawn check mark) without any change to that primitive; see `select.ts`'s file header.
export * from './select.js';
// `menuTriggerClass()`, `contextMenuTriggerClass()`, `menubarClass()` and the shared popup and item
// functions: pure class-string functions for `@statebloom/view`'s headless `overlays/menu-element.js`,
// `context-menu-element.js` and `menubar-element.js` without any change to them; see `menu.ts`'s
// file header.
export * from './menu.js';
// `popoverTriggerClass()`/`popoverContentClass()` and `tooltipContentClass()`: pure class-string
// functions for `@statebloom/view`'s headless `overlays/popover-element.js` and
// `overlays/tooltip-element.js` (an outline trigger and a popup panel; an inverted bubble) without any
// change to them; see `popover.ts`'s and `tooltip.ts`'s file headers.
export * from './popover.js';
export * from './tooltip.js';
export * from './date-picker.js';
export type { AutocompleteToken } from './autocomplete.js';
// `openDialog()` / `openAlertDialog()`: the generic imperative modal factories, composing
// `@statebloom/view`'s headless `DialogElement` (focus trap, Escape, backdrop hit-test) and adding
// only the role distinction plus the message/body/actions body shape. See packages/ui/DESIGN.md, "dialog.ts",
// for the i18n-boundary and `persistent` arguments.
export * from './dialog.js';
// `openDrawer()`: the Drawer/Sheet slide-in panel primitive, composing the same `DialogElement`
// `openDialog()` does, with its `placement` and a direction-aware enter
// and exit slide through native `Element.animate`. See `drawer.ts`'s file header for the
// anchor-naming, one-primitive-vs-two, sizing, and motion decisions.
export * from './drawer.js';
// `input.js` also exports `InputAddon` and the `prefixAddon`/`suffixAddon` fields on
// `InputOptions` (prefix/suffix icon/text/action composition); see `input.ts`'s file header
// for the design rationale.
export * from './input.js';
export * from './slider.js';
export * from './switch.js';
export * from './tabs.js';
// Multiline sibling of `input.js`: a separate element and options type, not a `multiline` flag on
// `InputOptions` (see `textarea.ts`'s file header for why).
export * from './textarea.js';
export * from './file-input.js';
// A number in the user's locale: a text field with `role="spinbutton"` and two buttons.
export * from './number-input.js';
// The multi-box one-time-code input: one real `<input>` (label, autocomplete="one-time-code",
// inputmode=numeric) plus `aria-hidden` presentational boxes, never N separate real inputs. See
// packages/ui/DESIGN.md, "otp-input.ts", for the autofill/screen-reader/auto-advance argument against N
// inputs.
export * from './otp-input.js';
