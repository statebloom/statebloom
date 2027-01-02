# @statebloom/ui

The **installable styled component layer**, providing 35 generic primitives (the table under
"Quick start"). It is the styled counterpart to the framework-neutral **`@statebloom/view`**: the
runtime ships the element/render/signals/forms machinery with no opinion on appearance; this package
ships 35 generic, **domain-free** primitives. All but `tabs` render with a real look; `tabs` renders only
the tab strip with no classes of its own, and `tabClass` is where you style it.

**No application-domain coupling crosses this boundary**: no i18n library, no copy policy, no
signals/experiment/notice domain type. What ships is generic; what is
Application-specific components are not part of this package (see "Scope" below).

## Quick start

```bash
npm install @statebloom/ui @statebloom/view
```

**1. Tailwind v4 entry (copy-paste).** Tailwind v4 does not scan `node_modules`, and every utility the
components use is a string literal inside `dist/*.js`. Without the two `@source` lines the components
render **unstyled**. Development reports it once in the console and names the missing line (SB415). If you style
the elements yourself, switch that check off with `:root { --sb-styles: own }`. `@statebloom/view` needs one too: the overlay/dialog surface
classes and the icon mirror utility live in its `dist`. Paths are relative to this CSS file:

```css
@import 'tailwindcss';
@import '@statebloom/ui/variants.css'; /* the `sb:` classes and :state() variants */
@import '@statebloom/ui/tokens.css'; /* optional starting-point theme */
@source '../node_modules/@statebloom/ui/dist';
@source '../node_modules/@statebloom/view/dist';
```

The components mark their classes with `sb:`, as in `sb:px-4`, and `variants.css` is what makes them
compile. A Tailwind build of this entry has rules for `sb:border-border-control` and
`sb:bg-success-strong`; without `variants.css` or the `@source` lines it has neither. No Tailwind pipeline? Use `styles.css` instead (see "No-build /
island styling" below), never both.

**2. Write the HTML.** Where an element takes a native control, write the control yourself. It keeps
its value, events and place in the form, and it works before scripts load. The element gives it its
look and what is missing around it:

```html
<sb-input hint="We never share it">
  <label>Email <input name="email" type="email" required /></label>
</sb-input>
<sb-button tone="info"><button type="submit">Subscribe</button></sb-button>
```

**A hint or an error from the server** shows without scripts when you write it yourself: a `<p>` inside
`sb-input`, `sb-textarea`, `sb-checkbox`, `sb-switch` or `sb-file-input`, outside the `<label>`, named by the
control's `aria-describedby`. The element leaves it there and gives it the look of a hint. With `invalid` on the
tag, the last `<p>` looks like the error; write `aria-invalid="true"` on the control too. `hint=` and
`error-message=` are added by script, so do not give them the same text, or it shows twice. Your page owns
what you wrote: remove the error and both attributes once the value is fixed.

```html
<sb-input invalid>
  <label
    >Email
    <input name="email" type="email" aria-invalid="true" aria-describedby="email-hint email-error"
  /></label>
  <p id="email-hint">We never share it.</p>
  <p id="email-error">Enter a full email address.</p>
</sb-input>
```

Or write attributes, and the element renders the control. Nothing shows before scripts load:

```html
<sb-input label="Email" name="email" type="email" required></sb-input>
```

**3. Register the elements.** They are inert until you register them: importing a module has no side
effect, so call its `define*()` once at boot. A list, such as the tabs, is a property. No element
needs an icon catalog; see [Icons](#icons-your-glyphs-or-the-built-in-ones) to use your own.

```ts
import { defineButton, defineInput, defineTabs } from '@statebloom/ui';

defineButton();
defineInput(); // registers <sb-input>; pass a tag, e.g. defineInput('app-input'), to rename it
defineTabs();

const sections = document.querySelector('sb-tabs')!;
sections.tabs = [
  { content: 'Files', value: 'files' },
  { content: 'Mail', value: 'mail' },
];
sections.addEventListener('tab-change', () => show(sections.value));
```

**In a lit template**, each component is a typed function. `button()`, `badge()` and the other
stateless ones return their markup and need no registration. The functions of stateful elements,
such as `input()`, write the tag and register it:

```ts
html`${input({ label: 'Email', name: 'email', onChange: (email) => save(email) })}
${button({ tone: 'info', type: 'submit' }, 'Subscribe')}`;
```

**In a framework**, write the tag. `defaultValue` starts a field, `value` drives it, and a page
rendered on a server needs `defer-hydration`: see
[Attributes, properties and events](#attributes-properties-and-events) and the "Coming from" page of
your framework at <https://docs.statebloom.dev/coming-from-react/>.

**4. Load the merge entry** if you pass classes that conflict with a primitive's own through
`class` (`button({ class: 'px-8' })`): `import '@statebloom/ui/merge';` once at boot. Without it
both classes stay on the element and CSS source order picks the winner. "Class-merge (`cn`)" below
says what it costs and when an override still loses.

### Components

Kind: **element** = custom element, call the `define*` first, then write its attributes and
properties (see [Attributes, properties and events](#attributes-properties-and-events));
**template** = function returning a `TemplateResult`; **class** = function returning a Tailwind class
string for your own markup; **handle** = imperative function returning a handle (mounts its own element).
A module with two kinds has the same component in both forms; use the element where you do not write
lit templates.
Every one is exported from `@statebloom/ui` and from its subpath, `@statebloom/ui/<module>`.

| Module / subpath    | Kind              | Entry point(s)                                                                                                                                                    | Default tag          |
| ------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `avatar`            | element           | `defineAvatar`, `avatar`                                                                                                                                          | `sb-avatar`          |
| `checkbox`          | element           | `defineCheckbox`, `checkbox`                                                                                                                                      | `sb-checkbox`        |
| `date-picker`       | element           | `defineDatePicker`, `datePicker`                                                                                                                                  | `sb-date-picker`     |
| `file-input`        | element           | `defineFileInput`, `fileInput`                                                                                                                                    | `sb-file-input`      |
| `input`             | element           | `defineInput`, `input`                                                                                                                                            | `sb-input`           |
| `otp-input`         | element           | `defineOtpInput`, `otpInput`                                                                                                                                      | `sb-otp-input`       |
| `number-input`      | element           | `defineNumberInput`, `numberInput`                                                                                                                                | `sb-number-input`    |
| `slider`            | element           | `defineSlider`, `slider`                                                                                                                                          | `sb-slider`          |
| `switch`            | element           | `defineSwitch`, `switchControl`                                                                                                                                   | `sb-switch`          |
| `tabs`              | element           | `defineTabs`, `tabs`                                                                                                                                              | `sb-tabs`            |
| `textarea`          | element           | `defineTextarea`, `textarea`                                                                                                                                      | `sb-textarea`        |
| `app-shell`         | element           | `defineAppShell`, `appShell`                                                                                                                                      | `sb-app-shell`       |
| `badge`             | template, element | `badge`, `badgeClass`, `defineBadge`                                                                                                                              | `sb-badge`           |
| `breadcrumb`        | template, element | `breadcrumb`, `breadcrumbClass`, `defineBreadcrumb`                                                                                                               | `sb-breadcrumb`      |
| `button`            | template, element | `button`, `buttonClass`, `defineButton`                                                                                                                           | `sb-button`          |
| `callout`           | element           | `defineCallout`, `callout`, `calloutClass`                                                                                                                        | `sb-callout`         |
| `card`              | template, element | `card`, `cardClass`, `defineCard`                                                                                                                                 | `sb-card`            |
| `conflict-notice`   | template, element | `conflictNotice`, `conflictNoticeClass`, `conflictNoticeItemClass`, `defineConflictNotice`                                                                        | `sb-conflict-notice` |
| `data-list`         | template, element | `dataList`, `dataListClass`, `defineDataList`                                                                                                                     | `sb-data-list`       |
| `empty-state`       | template, element | `emptyState`, `emptyStateClass`, `defineEmptyState`                                                                                                               | `sb-empty-state`     |
| `error-state`       | template, element | `errorState`, `errorStateClass`, `defineErrorState`                                                                                                               | `sb-error-state`     |
| `item`              | template, element | `item`, `itemClass`, `defineItem`                                                                                                                                 | `sb-item`            |
| `pagination`        | template, element | `pagination`, `paginationRange`, `definePagination`                                                                                                               | `sb-pagination`      |
| `progress`          | template, element | `progress`, `progressClass`, `defineProgress`                                                                                                                     | `sb-progress`        |
| `reject-notice`     | template, element | `rejectNotice`, `rejectNoticeClass`, `rejectNoticeItemClass`, `defineRejectNotice`                                                                                | `sb-reject-notice`   |
| `side-nav`          | element           | `defineSideNav`, `sideNav`                                                                                                                                        | `sb-side-nav`        |
| `skeleton`          | template, element | `skeleton`, `skeletonClass`, `defineSkeleton`                                                                                                                     | `sb-skeleton`        |
| `sparkline`         | template, element | `sparkline`, `SparklineOptions`, `defineSparkline`                                                                                                                | `sb-sparkline`       |
| `spinner`           | template, element | `spinner`, `spinnerClass`, `defineSpinner`                                                                                                                        | `sb-spinner`         |
| `sync-status`       | template, element | `syncStatus`, `syncStatusClass`, `syncStatusPhase`, `syncStatusState`, `defineSyncStatus`                                                                         | `sb-sync-status`     |
| `accordion`         | class             | `accordionClass`, `accordionItemClass`, `accordionHeadingClass`, `accordionTriggerClass`, `accordionPanelClass`                                                   | n/a                  |
| `menu`              | class             | `menuTriggerClass`, `contextMenuTriggerClass`, `menubarClass`, `menubarTriggerClass`, `menuContentClass`, `menuItemClass`, `menuSeparatorClass`, `menuLabelClass` | n/a                  |
| `popover`           | class             | `popoverTriggerClass`, `popoverContentClass`                                                                                                                      | n/a                  |
| `radio-card`        | class             | `radioCardClass`, `radioGroupCardClass`                                                                                                                           | n/a                  |
| `resizable`         | class             | `resizableClass`, `resizablePaneClass`, `resizableGutterClass`, `resizableHandleClass`, `resizableStepClass`                                                      | n/a                  |
| `segmented-control` | class             | `segmentedControlClass`, `segmentedItemClass`                                                                                                                     | n/a                  |
| `select`            | class             | `selectClass`, `selectTriggerClass`, `selectContentClass`, `selectItemClass`                                                                                      | n/a                  |
| `tooltip`           | class             | `tooltipContentClass`                                                                                                                                             | n/a                  |
| `checkbox-group`    | element           | `defineCheckboxGroup`, `checkboxGroup`, `checkboxGroupSummaryState`                                                                                               | `sb-checkbox-group`  |
| `dialog`            | handle            | `openDialog`, `openAlertDialog`, `dialogBody`, `dialogFooter`                                                                                                     | n/a                  |
| `drawer`            | handle            | `openDrawer`                                                                                                                                                      | n/a                  |

`cn` (the class merge) and `composeDescribedBy` are exported from the root as well. The element
primitives also have their `<NAME>_DEFAULT_TAG` constant (e.g. `TABS_DEFAULT_TAG`).

### Size, variant, tone and the other axes

Each option name means one thing in every primitive (`guides/design-system-authoring.md` §1):
`variant` is visual weight, `size` is the `sm`/`md`/`lg` scale, `tone` is semantic intent. A
choice of markup arrangement is `layout` and a choice of outline is `shape`. The default is in bold.

| Primitive                                 | `variant`                                   | `size`                     | `tone`                                                      | Other                                  |
| ----------------------------------------- | ------------------------------------------- | -------------------------- | ----------------------------------------------------------- | -------------------------------------- |
| `button`, `buttonClass`                   | **`primary`**, `outline`, `ghost`, `subtle` | `sm`, **`md`**, `lg`       | `accent`, `neutral`, `info`, `success`, `warning`, `danger` |                                        |
| `badge`, `badgeClass`                     |                                             |                            | **`neutral`**, `info`, `success`, `warning`, `danger`       |                                        |
| `card`, `cardClass`                       |                                             | `sm`, **`md`**, `lg`       | **`neutral`**, `info`, `success`, `warning`, `danger`       |                                        |
| `callout`                                 |                                             |                            | **`neutral`**, `info`, `success`, `warning`, `danger`       |                                        |
| `input`, `textarea`, `selectTriggerClass` |                                             | `sm`, **`md`**, `lg`       |                                                             |                                        |
| `avatar`, `spinner`                       |                                             | `sm`, **`md`**, `lg`       |                                                             |                                        |
| `progress`                                |                                             | `sm`, **`md`**, `lg`       | `neutral`, `info`, `success`, `warning`, `danger`           |                                        |
| `dialog`, `drawer`                        |                                             | `sm`, **`md`**, `lg`, `xl` |                                                             |                                        |
| `emptyState`                              |                                             | `sm`, **`lg`**             |                                                             |                                        |
| `checkbox`, `checkboxGroup`               |                                             |                            |                                                             | `layout`: **`inline`**, `card`         |
| `errorState`                              |                                             |                            |                                                             | `layout`: **`page`**, `banner`         |
| `skeleton`                                |                                             |                            |                                                             | `shape`: **`text`**, `block`, `circle` |

The form controls share their heights: `input` and `selectTriggerClass` are 32px at `sm`, 40px at
`md` and 48px at `lg`, and `textarea` takes the same padding and type size per step.

The default `tone` of `button` depends on the `variant`: `primary` is `accent`, the theme's brand
colour, and `outline`, `ghost` and `subtle` are `neutral`. `pagination` marks the current page with a
`primary` button, so it is `accent` too.

`progress` has no default `tone`: omitted, its fill is the accent colour. Colour is not the only
signal, so the `label` (or text beside the bar) must say what a toned bar means.

Every `button` variant and tone changes its background on hover. A pressed button moves down 1px and
takes its hover background, which is the only colour change a touch screen shows; the 1px move is
also visible in forced-colors mode. The gallery's Button section renders the whole variant and tone
matrix.

## Styling contract (ADR-0008)

The factories follow the existing **light-DOM, state-attribute/`aria-*`, `@theme`-bridged-utility**
model (`guides/design-system-authoring.md`):

- Factories emit **Tailwind-v4 utility class strings** bridged to `@theme` design tokens (e.g.
  `bg-success-strong`, `text-app-fg`, `data-[highlighted]:bg-accent-soft`, `border-border-control`).
- Elements render into the **light DOM** (the text of `<sb-select-trigger>` is the one exception) and expose state through **two channels,
  chosen by what kind of node carries the state** (ADR-0008 §6 and §7):
  - **A real custom element** exposes its own state as a **custom state** on
    `ElementInternals.states`, styled `:state(name)`. It cannot be forged from consumer code, because the
    handle is private to the element. This covers `<sb-radio>`, `<sb-toggle>`, the
    accordion parts, the select parts, `<sb-resizable>` and the form elements (`loading`,
    `readonly`, `dirty`). Style them with the `state-*` variants below.
  - **A plain templated child** (`<button>`, `<label>`, `<span>` inside a factory's lit template), a
    consumer-authored node, or a generated row host keeps a **`data-*` attribute**: `attachInternals()`
    throws on anything that is not a custom element, so `:state()` is unavailable there. This
    covers `switch`, `tabs`, `checkbox`, `slider`, `date-picker`, `progress` and `pagination`, and the
    parts you write for the menus, `popover`, `tooltip` and `resizable`.

  ARIA attributes are emitted alongside both. Screen readers read those, and a custom state is
  invisible to assistive tech and to axe-core, which is why the ARIA channel is always emitted. Do not
  style an ARIA attribute the library writes: style the `data-*` attribute or state beside it. Style
  only the ARIA you write yourself, `aria-disabled` on a menu item and `aria-pressed` or
  `aria-disabled` on a button (ADR-0008 §9).

- A consumer themes via those tokens **and** via the `class` passthrough, which **wins on
  conflict** (see "Class-merge" below). No new contract is invented here.

### Styling hooks

What a stylesheet can target on each custom element this package registers. The table is generated
from the element sources (`node scripts/check-generated.mjs --write`), and
`custom-elements.json` carries the same `:state()` names (`cssStates`) and custom properties
(`cssProperties`) for tools that read the manifest.

<!-- generated:ui-styling-hooks -->

| Tag                   | `:state()`                                           | `data-*`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Custom properties read                                                                                                                              | `size`         |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `sb-app-shell`        | none                                                 | `data-app-shell-toggle` `data-state` `data-app-shell-measure`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `--sb-control-md` `--sb-target-min` `--spacing` `--sb-app-shell-top`                                                                                | none           |
| `sb-avatar`           | none                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | none                                                                                                                                                | `sm` `md` `lg` |
| `sb-badge`            | none                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `--sb-radius-sm`                                                                                                                                    | none           |
| `sb-breadcrumb`       | none                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | none                                                                                                                                                | none           |
| `sb-button`           | none                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | none                                                                                                                                                | `sm` `md` `lg` |
| `sb-callout`          | none                                                 | `data-callout-heading` `data-callout-text` `data-callout-description` `data-callout-action` `data-callout-word` `data-tone`                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `--spacing` `--sb-control-sm`                                                                                                                       | none           |
| `sb-card`             | none                                                 | `data-card-media` `data-card-header` `data-card-body` `data-card-footer`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | none                                                                                                                                                | `sm` `md` `lg` |
| `sb-checkbox`         | none                                                 | `data-invalid`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | none                                                                                                                                                | none           |
| `sb-checkbox-group`   | none                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | none                                                                                                                                                | none           |
| `sb-conflict-notice`  | none                                                 | `data-conflict-id` `data-conflict-notice` `data-conflict-field`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | none                                                                                                                                                | none           |
| `sb-data-list`        | none                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | none                                                                                                                                                | none           |
| `sb-date-picker`      | none                                                 | `data-date-picker-input` `data-date-picker-trigger` `data-date-picker-dialog` `data-date-picker-day` `data-placement` `data-date-picker-input-start` `data-date-picker-input-end` `data-invalid` `data-date-picker-hint` `data-date-picker-error` `data-date-picker-error-field` `data-date-picker-group` `data-state` `data-date-picker-prev-month` `data-date-picker-next-month` `data-date` `data-disabled` `data-in-range` `data-outside` `data-selected` `data-today` `data-date-picker-clear` `data-date-picker-range-announcement` `data-date-picker-presets` `data-date-picker-preset` | `--sb-control-sm` `--sb-target-min` `--sb-control-md` `--sb-control-lg` `--spacing` `--sb-accent-strong` `--sb-accent-contrast`                     | `sm` `md` `lg` |
| `sb-declarative-form` | `:state(loading)` `:state(readonly)` `:state(dirty)` | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `--sb-target-min` `--sb-radius-sm` `--sb-border` `--sb-surface-muted`                                                                               | none           |
| `sb-empty-state`      | none                                                 | `data-empty-state-heading` `data-empty-state-action` `data-empty-state-icon` `data-empty-state-description`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | none                                                                                                                                                | `lg` `sm`      |
| `sb-error-state`      | none                                                 | `data-error-state-message` `data-error-state-actions`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | none                                                                                                                                                | none           |
| `sb-file-input`       | none                                                 | `data-invalid` `data-state` `data-file-remove` `data-dragging`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `--sb-control-md` `--sb-target-min`                                                                                                                 | none           |
| `sb-input`            | none                                                 | `data-invalid`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | none                                                                                                                                                | `sm` `md` `lg` |
| `sb-item`             | none                                                 | `data-item-heading` `data-item-actions` `data-item-media` `data-item-description`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | none                                                                                                                                                | none           |
| `sb-number-input`     | none                                                 | `data-invalid` `data-disabled` `data-number-step`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | none                                                                                                                                                | `sm` `md` `lg` |
| `sb-otp-input`        | none                                                 | `data-invalid` `data-otp-active` `data-otp-index`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `--spacing` `--sb-target-min`                                                                                                                       | none           |
| `sb-pagination`       | none                                                 | `data-current` `data-disabled` `data-pagination-range` `data-pagination-compact`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `--sb-control-sm` `--sb-target-min`                                                                                                                 | none           |
| `sb-progress`         | none                                                 | `data-state`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `--sb-surface-muted` `--sb-accent-strong` `--sb-neutral-strong` `--sb-info-strong` `--sb-success-strong` `--sb-warning-strong` `--sb-danger-strong` | `sm` `md` `lg` |
| `sb-reject-notice`    | none                                                 | `data-reject-id` `data-reject-notice` `data-reason`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | none                                                                                                                                                | none           |
| `sb-side-nav`         | none                                                 | `data-current`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `--sb-target-min`                                                                                                                                   | none           |
| `sb-skeleton`         | none                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | none                                                                                                                                                | none           |
| `sb-slider`           | none                                                 | `data-slider-thumb` `data-slider-track` `data-slider-marks` `data-slider-mark` `data-value` `data-slider-mark-label` `data-thumb-index` `data-disabled` `data-dragging` `data-name`                                                                                                                                                                                                                                                                                                                                                                                                            | `--sb-target-min` `--sb-surface-muted` `--sb-accent-strong` `--spacing`                                                                             | none           |
| `sb-sparkline`        | none                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `--sb-surface-muted` `--sb-radius-sm`                                                                                                               | none           |
| `sb-spinner`          | none                                                 | none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | none                                                                                                                                                | `sm` `md` `lg` |
| `sb-switch`           | none                                                 | `data-invalid` `data-state` `data-disabled`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `--sb-accent-strong` `--sb-target-min`                                                                                                              | none           |
| `sb-sync-status`      | none                                                 | `data-sync-status` `data-phase`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | none                                                                                                                                                | none           |
| `sb-tabs`             | none                                                 | `data-tab-value` `data-disabled` `data-selected`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `--sb-target-min`                                                                                                                                   | none           |
| `sb-textarea`         | none                                                 | `data-invalid`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | none                                                                                                                                                | `sm` `md` `lg` |

<!-- /generated:ui-styling-hooks -->

- `data-*` lists every `data-` attribute the element's module writes or selects on, on the host or on
  a node it renders; the gallery's rendered markup shows which. `data-testid` is for tests and is not
  a styling hook, so it is left out.
- "Custom properties read" lists the `var(--…)` reads in the element's own module. Colours that
  arrive through utility classes (`bg-accent-strong`) are tokens from `tokens.css` and are not listed
  here.
- `size` lists the values of the element's `size` attribute.
- The compound elements these primitives compose (`sb-radio`, `sb-toggle`, the accordion and select
  parts, `sb-dialog`) belong to `@statebloom/view`. Their `:state()` names and events are in that
  package's `custom-elements.json`.
- There is no `::part()` and no `part` attribute: the elements render into the light DOM, so a
  descendant selector reaches everything.
- `setTagPrefix()` renames the tags. A selector that names one (`sb-input[data-invalid]`) stops
  matching under another prefix, so select on the attribute or state alone (`[data-invalid]`,
  `:state(open)`) or use the Tailwind variant (`data-[invalid]:`).

**Stability.** The default tags, the `:state()` names and the `data-*` names in the table are part of
the package's public surface, in the same sense as a token name. A rename or removal is listed as
breaking in the changeset and the changelog; before 1.0 it can ship in a minor release. A `data-`
attribute that is not in the table is an internal detail.

### `variants.css`: required with Tailwind

**Import `variants.css` alongside your Tailwind entry.** It declares the `sb:` variant, which every class
of a component starts with, so without it the components render unstyled. It also declares the
`state-*` variants, which Tailwind 4 does not have: without them the `state-checked:`/`state-on:`/`state-open:`/`state-selected:`/`state-disabled:`/`state-horizontal:`
utilities that `radioCardClass()`, `segmentedItemClass()`, `accordionTriggerClass()` and
`resizableClass()` emit compile to **nothing, silently**:

```css
@import 'tailwindcss';
@import '@statebloom/ui/variants.css'; /* the `sb:` classes and :state() variants */
@import '@statebloom/ui/tokens.css'; /* optional starting-point theme */
@source '../node_modules/@statebloom/ui/dist';
@source '../node_modules/@statebloom/view/dist';
```

Unlike `tokens.css`, `variants.css` has no counterpart in `tokens.json` and is not a
theme: importing it changes no colours, only which selectors compile. Note the states are
**presence-only**: there is a `state-open` variant and no `state-closed`, because a `CSSStateSet` has
no values; style the "closed" case as the base rule.

`variants.css` also replaces Tailwind's `dark` variant. Tailwind's own `dark:` reads only
`prefers-color-scheme`, so it ignores `data-theme`. With `variants.css`, `dark:` applies inside
`data-theme="dark"` or `"dark-high-contrast"` (and the Catppuccin dark flavors `frappe`,
`macchiato` and `mocha`), and, when the OS asks for dark, under `data-theme="system"` or an
`<html>` with no `data-theme`. A selector cannot tell which `data-theme` ancestor is nearest, so
inside a light subtree nested in a dark one `dark:` still applies. The colour tokens always follow
the nearest `data-theme`; prefer them to `dark:` where subtrees mix.

This headless, zero-CSS, light-DOM posture is also why CSS `@scope` is on watch-only status rather
than adopted as a scoping mechanism here: the descendant-bleed problem `@scope` solves does not arise
when there is no authored CSS to bleed.

## Class-merge (`cn`)

`@statebloom/ui` ships its **own `cn`**: `cx` from `@statebloom/view` for conditional/array/object inputs, plus an **opt-in**
`tailwind-merge` step (like shadcn/ui's `twMerge(cx(...))`). A factory composes its base classes with the
consumer's optional `class` passed **last**; with the merge entry loaded, on a Tailwind conflict (`sb:px-3` vs a
consumer's `px-6`) the last value is kept, so the consumer's override wins.

`tailwind-merge` is ~8.7 KB gzip, so it is **not** imported by `cn` or any component: a page that
renders one `badge()` does not ship it, and without the merge entry `cn` is a plain join. Both classes then
stay on the element, and yours still wins in a Tailwind build: the rules of the `sb:` classes have no
specificity. The merge entry also takes away a default that your class replaces only in part or that is
keyed to the same state (`data-[state=checked]:bg-…`). To have it, import the entry
once at boot (the island example's import map lists `tailwind-merge` because the package depends on
it, but the page does not import the entry, so its `cn` is a plain join):

```ts
import '@statebloom/ui/merge';
```

It registers `tailwind-merge` with `cn` (`setClassMerger`); `package.json` lists `dist/merge.js` in
`sideEffects` so bundlers keep that registration. This is a hard dependency of **this styled package
only**; the `@statebloom/view` core takes no `tailwind-merge` dependency (it ships the lighter
`cx`). Consuming applications can re-consume this `cn`, so there is exactly one implementation across the app and package.

**Per-component byte budget (gzip, `src/cn.node.test.ts`).** Importing only the template function,
bundled with vite, minified ESM, browser: `skeleton` 3,746 → ≤ 4,400; `badge` 4,012 → ≤ 4,700; `card`
3,953 → ≤ 4,700; `button` 7,768 → ≤ 8,900; `dialog` 26,321 → ≤ 27,500; the merge entry alone is 9,904.
The test also fails if any of these bundles contains `tailwind-merge` or the element of the same module. `openDialog()` creates an `<sb-dialog>`, which is in its number.

`cn` reads `sb:px-3` as `px-3`, and is configured with this package's own `@theme` tokens (the four `shadow-*` and six `z-*` tiers,
`text-2xs`, `duration-fast`/`-base`/`-slow`, `ease-standard`, `rounded-control`, `rounded-surface`,
`ring-focus`, `outline-focus`, `stroke-icon`), so a consumer
`shadow-none`, `text-xs`, `duration-200`, `rounded-none`, ring width or z-index class
replaces the default instead of sitting beside it. Every factory and element that has classes of
its own and a `class` option merges that option through `cn`, including `skeleton`, `spinner`,
`emptyState`, `errorState`, the `date-picker` trigger and the `slider` track. `tabs` renders no
classes of its own, so its `class`, `tabClass` and per-tab `class` are joined as given.

**When a consumer class still loses.** The merge decides which classes reach the element; the
cascade decides which of their rules apply. Even with the merge entry loaded:

- **The class has to compile.** A Tailwind build that scans your sources generates every class you
  pass. The island stylesheet, `styles.css`, is a closed set: it holds the `sb:` classes the primitives
  use and nothing else, so `class: 'px-10'` adds no rule there. On
  the island, override with plain CSS instead ("Overriding the island with plain CSS" below).
- **A state-keyed default beats a plain class while the state holds.** `tailwind-merge` replaces
  `sb:bg-surface` with your `bg-accent-soft`, but it keeps a default such as
  `sb:data-[state=checked]:bg-accent-soft` or `sb:state-on:bg-surface`, because the variant makes it a
  different group. Its selector has the specificity of the state alone (0-1-0), the same as your plain
  class, and comes later in the stylesheet, so it wins whenever the state is on. Pass the same variant to override it: `data-[state=checked]:bg-success-soft`.
- **Unlayered CSS beats layered CSS.** A Tailwind build puts its utilities in `@layer utilities`, so
  an unlayered rule anywhere on the page (a site stylesheet's `button { … }`) beats your class too.

## Theming: the token companion

The factories reference `@theme` tokens by name; a host must supply them for the utilities to exist
and resolve. This package ships a **runnable starting-point theme**, `@statebloom/ui/tokens.css`:

```css
@import 'tailwindcss';
@import '@statebloom/ui/variants.css'; /* the `sb:` classes and :state() variants */
@import '@statebloom/ui/tokens.css'; /* or provide equivalent @theme tokens of your own */
@source '../node_modules/@statebloom/ui/dist';
@source '../node_modules/@statebloom/view/dist';
```

`tokens.css` is **minimal**: it defines only the tokens the shipped factories reference, as the OKLCH
equivalents of a calm-light palette (a coherent baseline), plus dark, high-contrast and
dark high-contrast variants of the same token names. It has one other density (see
"Density" below). It is a **starting point**: it has no 12-step ramps and no named brand themes (a brand accent is a
recipe, see "A brand accent" below). It does define the full layer
scale (six `z-*` tiers and four `shadow-*` tiers, see "Structure" below) so a host's sticky header
or debug overlay stacks in the same order as the primitives. An adopter re-points a single
`:root` custom property to re-theme every bridged utility. A consuming application can supply its own
richer theme stylesheet (named themes, 12-step OKLCH ramps, more densities) as the source of
truth and point Tailwind's `@source` at this package so the extracted utilities are still generated
(the `@source` lines in "Quick start"). The four Catppuccin flavors ship
beside `tokens.css` as a separate, optional stylesheet (see "Catppuccin themes" below).

### Density: the `data-density` attribute

`data-density="compact"` on `<html>`, or on any element, makes every control inside it smaller: a medium
button or field is 32px high instead of 40px. The switch keeps its size, and grid rows keep the
`rowHeight` you give.

```html
<html data-density="compact"></html>
```

It sets Tailwind's `--spacing` to `0.2rem` there, so in an application with Tailwind your own spacing
utilities inside the element tighten too. `tokens.css` sets `--spacing` nowhere else. For another value,
write `[data-density='compact'] { --spacing: 0.22rem; }`; any other name for the attribute works the same way.

Three properties hold the minimum height of a button, a field and a select trigger: `--sb-control-sm`,
`--sb-control-md` and `--sb-control-lg` (32, 40 and 48px). `--sb-target-min` is the smallest target: 24px,
and 44px where any pointer is coarse, so controls are larger on a touch screen. To keep 24px there, set it
on `:root` inside `@media (any-pointer: coarse)`. These are the sizes in success criteria 2.5.8 (AA) and 2.5.5 (AAA). The
Tokens page lists every token with its default.

### Switching themes: the `data-theme` attribute

Themes are plain CSS, switched by an attribute. No script is required, and the package ships no
runtime helper: setting the attribute is the whole API.

```html
<html data-theme="dark">
  …
  <section data-theme="light">this subtree is light</section>
</html>
```

| `data-theme`         | Result                                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| _absent_ on `<html>` | Same as `system`.                                                                                              |
| `system`             | The OS preference, in the order given below the table. Tracks OS changes live.                                 |
| `light`              | The light theme (each token's `$value` in `tokens.json`).                                                      |
| `dark`               | The dark theme.                                                                                                |
| `high-contrast`      | A light-appearance theme for `prefers-contrast: more` users.                                                   |
| `dark-high-contrast` | A dark-appearance theme for users who ask for both dark and more contrast.                                     |
| `latte`              | Catppuccin Latte, a light theme. Needs `@statebloom/ui/themes/catppuccin.css` (see "Catppuccin themes" below). |
| `frappe`             | Catppuccin Frappé, a dark theme. Needs `themes/catppuccin.css`.                                                |
| `macchiato`          | Catppuccin Macchiato, a dark theme. Needs `themes/catppuccin.css`.                                             |
| `mocha`              | Catppuccin Mocha, a dark theme. Needs `themes/catppuccin.css`.                                                 |
| _any_, in print      | Always the light tokens and `color-scheme: light` (`@media print`), so paper never gets dark-theme text.       |

Under `system`, `prefers-contrast: more` together with `prefers-color-scheme: dark` gives
`dark-high-contrast`, `prefers-contrast: more` alone `high-contrast`, `prefers-color-scheme: dark`
alone `dark`, and anything else `light`.

Every theme also sets `color-scheme`, so native controls and scrollbars follow it. The attribute
works on any element, not only `<html>`: the tokens are literal custom properties, so a nested
`data-theme` re-declares them for that subtree and every bridged utility inside it follows.

**Overriding.** Every theme selector is wrapped in `:where()` (zero specificity), so your own
`:root { --sb-accent-strong: … }` beats the shipped value in **every** theme, whatever the load order.
That is rarely what you want for a colour: one value then has to work on the light and the dark
surfaces. To override one theme only, target it where it is pinned (`[data-theme='dark'] { … }`)
and where the OS picks it (the same declarations inside `@media (prefers-color-scheme: dark)` on
`:root:not([data-theme]), [data-theme='system']`). "A brand accent" below does this for every
theme. To pin a page to one theme regardless of the OS (for example a light-only host page
embedding the island stylesheet), set `data-theme="light"` on `<html>`.

The focus ring follows the accent: `--sb-focus-ring` is `var(--sb-accent-strong)` in every theme, so an
override of `--sb-accent-strong` moves the ring too. Override `--sb-focus-ring` itself only to give the
ring a colour of its own, and then in every theme block you override; it needs 3:1 against
`--sb-app-bg`, `--sb-surface` and `--sb-surface-muted` (WCAG 1.4.11).

**Persisting a choice** is application policy, so it stays in your code. Render the attribute from
the server when you can (no flash, no script); otherwise set it from a small synchronous script in
`<head>`, before first paint:

```js
document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'system';
```

The values live in `tokens.json` as `$extensions["app.statebloom.themes"]` on each colour token
(`dark`, `high-contrast`, `dark-high-contrast`); `tokens.css` is generated from it (see "Design
tokens" below).

### A brand theme from a file

`statebloom-theme` writes a theme for all four modes from the file with your design tokens, and prints what
became of your brand color. It runs with Node alone.

```bash
npx --no -- statebloom-theme brand.json --accent color.brand.primary --out src/theme.css
```

Load the file after `styles.css`, or after `tokens.css` in a Tailwind build. It sets only the tokens that
change, with the selectors `tokens.css` has, so `data-theme` and your own `:root` overrides work as before.
Load it before `themes/catppuccin.css`, whose flavors then keep their colors.

- `--accent` names the token of your brand color. It becomes `--sb-accent-strong` as it is where it reaches 3:1
  on the surfaces. Elsewhere its lightness moves to the nearest value that does. The other accent colors take
  its hue. In the high-contrast modes derived colors aim for 7:1 for text and 4.5:1 for the rest.
- `--neutral` names a gray that gives surfaces, borders, text and the neutral tone its hue. `--font`,
  `--heading-font` and `--radius` take a token or a value.
- The file is DTCG 2025.10 with nested groups and aliases. Colors are `srgb`, `oklch`, `display-p3` or hex
  strings. With one file per mode, add `--dark`, `--high-contrast` and `--dark-high-contrast`.
- Figma's export is read as Figma's documentation describes it. It is not tested with a real export.
- A color the file sets for a StateBloom token, such as `sb.accent.contrast`, wins. If it misses its contrast,
  the command writes nothing, exits with 1 and names the nearest color of its hue that passes. It exits with 2
  when it cannot read the options or a file.

[A theme from your brand](https://docs.statebloom.dev/brand-theme/) has the details.

### A brand accent

This is what the command does for the accent, by hand.

A brand is not a fifth `data-theme` value: `data-theme` picks the mode (light, dark, high
contrast), and a brand has to look right in each of them. So a brand recipe re-points the six
`--sb-accent-*` properties once per mode, in the same selectors `tokens.css` uses, in a stylesheet
loaded after it (or after `styles.css`, whose tokens sit in `@layer theme`):

| Mode               | Pinned by                         | Picked by the OS (no `data-theme`, or `system`)           |
| ------------------ | --------------------------------- | --------------------------------------------------------- |
| light              | `:root`, `data-theme="light"`     | no preference                                             |
| dark               | `data-theme="dark"`               | `prefers-color-scheme: dark`                              |
| high-contrast      | `data-theme="high-contrast"`      | `prefers-contrast: more`                                  |
| dark-high-contrast | `data-theme="dark-high-contrast"` | `prefers-color-scheme: dark` and `prefers-contrast: more` |

Each mode sets `--sb-accent-soft`, `--sb-accent-soft-border`, `--sb-accent-soft-text`, `--sb-accent-strong`,
`--sb-accent-strong-hover` and `--sb-accent-contrast`. Keep the lightness of the shipped values for that
mode and change hue and chroma: the lightness is what carries the contrast. The focus ring needs
nothing, as it follows `--sb-accent-strong`. This violet example (hue 300)
reaches 7:1 or more for every text pair and for the focus ring in all four modes:

```css
/* brand.css: load after @statebloom/ui/tokens.css or styles.css */
:where(:root, [data-theme='light'], [data-theme='system']) {
  --sb-accent-soft: oklch(0.9428 0.02 300);
  --sb-accent-soft-border: oklch(0.8915 0.04 300);
  --sb-accent-soft-text: oklch(0.3546 0.1 300);
  --sb-accent-strong: oklch(0.4414 0.14 300);
  --sb-accent-strong-hover: oklch(0.3866 0.13 300);
  --sb-accent-contrast: oklch(0.9854 0.005 300);
}

:where([data-theme='dark']) {
  --sb-accent-soft: oklch(0.254 0.03 300);
  --sb-accent-soft-border: oklch(0.413 0.07 300);
  --sb-accent-soft-text: oklch(0.771 0.1 300);
  --sb-accent-strong: oklch(0.766 0.12 300);
  --sb-accent-strong-hover: oklch(0.816 0.1 300);
  --sb-accent-contrast: oklch(0.235 0.012 250);
}

:where([data-theme='high-contrast']) {
  --sb-accent-soft: oklch(0.955 0.025 300);
  --sb-accent-soft-border: oklch(0.72 0.08 300);
  --sb-accent-soft-text: oklch(0.26 0.1 300);
  --sb-accent-strong: oklch(0.4 0.14 300);
  --sb-accent-strong-hover: oklch(0.34 0.12 300);
  --sb-accent-contrast: oklch(0.99 0.002 264);
}

:where([data-theme='dark-high-contrast']) {
  --sb-accent-soft: oklch(0.25 0.03 300);
  --sb-accent-soft-border: oklch(0.62 0.08 300);
  --sb-accent-soft-text: oklch(0.93 0.03 300);
  --sb-accent-strong: oklch(0.87 0.06 300);
  --sb-accent-strong-hover: oklch(0.92 0.035 300);
  --sb-accent-contrast: oklch(0.15 0.005 264);
}

/* The OS-picked modes: the same values, in the same order as tokens.css, so the last match wins. */
@media (prefers-color-scheme: dark) {
  :where(:root:not([data-theme]), [data-theme='system']) {
    /* the six dark declarations above */
  }
}
@media (prefers-contrast: more) {
  :where(:root:not([data-theme]), [data-theme='system']) {
    /* the six high-contrast declarations above */
  }
}
@media (prefers-color-scheme: dark) and (prefers-contrast: more) {
  :where(:root:not([data-theme]), [data-theme='system']) {
    /* the six dark-high-contrast declarations above */
  }
}
```

Every selector is zero-specificity, as in `tokens.css`, so the order decides: the light block
first, the media blocks last, and the whole file after the package's stylesheet. The Catppuccin
flavors keep their own accent; add `[data-theme='mocha']` (and the others) blocks to brand them
too. `statebloom-theme` checks a palette of your own when its file sets these tokens (see above).

### Catppuccin themes

`@statebloom/ui/themes/catppuccin.css` adds the four [Catppuccin](https://catppuccin.com/) flavors
as `data-theme` values: `latte` (light), and `frappe`, `macchiato` and `mocha` (dark). The file is
optional and separate from `tokens.css`. It sets only `color-scheme` and the colour tokens, every one
of them in each flavor, and the flavors are not part of `tokens.json`. Load it **after** the
stylesheet that defines the shipped themes:

```css
@import 'tailwindcss';
@import '@statebloom/ui/variants.css';
@import '@statebloom/ui/tokens.css';
@import '@statebloom/ui/themes/catppuccin.css'; /* after tokens.css */
@source '../node_modules/@statebloom/ui/dist';
@source '../node_modules/@statebloom/view/dist';
```

```html
<link rel="stylesheet" href="https://esm.sh/@statebloom/ui@0.1.0/styles.css" />
<link rel="stylesheet" href="https://esm.sh/@statebloom/ui@0.1.0/themes/catppuccin.css" />
```

The esm.sh links are for prototyping: the page uses whatever the CDN serves for those URLs, and the
links carry no `integrity` check. A production page installs the package and bundles or self-hosts
the stylesheets.

In a Tailwind build the order decides: a flavor block and the light block of `tokens.css` both
match `<html>` with zero specificity (the light block through `:root`), so the later file wins.
Imported before `tokens.css`, `<html data-theme="mocha">` keeps the light tokens. The file declares
no cascade layer, so next to `styles.css` its rules beat that sheet's `@layer theme` blocks in
either order; load it second there too.

A flavor behaves like the shipped themes. It works on `<html>` or on any element for a subtree, it
sets `color-scheme`, and it prints in the light theme: the flavor blocks sit inside
`@media not print`, so on paper the print block of `tokens.css` applies. Your own
`:root { --sb-accent-strong: … }` beats every flavor; to change one flavor only, target it
(`[data-theme='mocha'] { … }`). If you keep overrides in `@layer theme` next to `styles.css`, import
the file into that layer after `styles.css` so they still win:
`@import '@statebloom/ui/themes/catppuccin.css' layer(theme);`.

The colours come from the Catppuccin palette v1.8.0. Base, mantle and crust are the surfaces; text,
subtext1 and subtext0 the text; surface0, surface1 and overlay0 the borders; blue, green, yellow, red
and sapphire the accent, success, warning, danger and info tones; the surface, subtext and overlay
greys the neutral tone. Where a published colour misses WCAG 2 AA on these surfaces (4.5:1 for
text, 3:1 for control borders, the focus ring, the accent and danger fills and every tone fill
against `surface-muted`), only its lightness
changes. Latte changes most: its accents are published too light for text on its light surfaces,
so its tone text and its blue, green, yellow and sapphire fills are darker. The header of
`themes/catppuccin.css` lists the mapping and marks every adjusted value.

Catppuccin is MIT licensed, Copyright (c) 2021 Catppuccin. This package's `NOTICE` carries the
licence text.

## Layout and text

`layout.css` has classes for the layout around your components. They are classes and not elements, so
they need no script and go on the element that fits: a `<main>`, a `<ul>`, a `<form>`, an `<h2>`.

| Class        | What it does                                                             | Attributes  |
| ------------ | ------------------------------------------------------------------------ | ----------- |
| `sb-page`    | Reading width (48rem), centered, with page padding and `--sb-font-body`. |             |
| `sb-stack`   | A column.                                                                | `data-gap`  |
| `sb-cluster` | A row that wraps, centered vertically.                                   | `data-gap`  |
| `sb-grid`    | Columns at least 16rem wide, as many as fit. One on a narrow screen.     | `data-gap`  |
| `sb-heading` | Heading size, weight and `--sb-font-heading`. The tag keeps its level.   | `data-size` |
| `sb-text`    | Text size and line height.                                               | `data-size` |
| `sb-divider` | A line, on an `<hr>`. It stays visible in forced colors.                 |             |

`data-gap` and `data-size` take `sm`, `md` (the default) and `lg`. Types do not check them: any other
value gives the default, with no message.

```html
<main class="sb-page">
  <form class="sb-stack" data-gap="sm" method="post">
    <h2 class="sb-heading" data-size="lg">Profile</h2>
    <p class="sb-text" data-size="sm">Everyone in your workspace sees this.</p>
    <sb-input>
      <label>Name <input name="name" /></label>
    </sb-input>
    <hr class="sb-divider" />
    <div class="sb-cluster">
      <sb-button><button type="submit">Save</button></sb-button>
      <sb-button variant="outline"><button type="reset">Reset</button></sb-button>
    </div>
  </form>
</main>
```

`styles.css` includes the classes. With your own Tailwind build, add this line to the entry of "Quick
start", which also imports the tokens they read:

```css
@import '@statebloom/ui/layout.css' layer(components);
```

Keep `layer(components)`. Without a layer the rules beat every utility. With it, a utility on the same
element wins (`class="sb-stack gap-1"`), and so does any rule of yours, because the classes have zero
specificity.

Stacks, clusters and grids remove the margin of their direct children, so the gap is the only space
between them. A child that is a `<dialog>` or has `popover` keeps its margin. A list keeps its markers
and indent. Spacing follows `--spacing`, so `data-density="compact"` makes the gaps smaller too.

## No-build / island styling

A consumer with no Tailwind pipeline of their own (mounting one `@statebloom/ui` element inside a
server-rendered page, the no-build adoption path) gets real component styling from a single
stylesheet:

```html
<link rel="stylesheet" href="https://esm.sh/@statebloom/ui@0.1.0/styles.css" />
```

The esm.sh link is for prototyping: the page uses whatever the CDN serves for that URL, and the link
carries no `integrity` check. A production page installs the package and bundles or self-hosts the
stylesheet.

`styles.css` is generated (`pnpm --filter @statebloom/ui run gen:styles`, from
`styles.entry.css`) and holds the tokens, the layout classes and a rule for every class that a
component of this package or of `@statebloom/view` uses, so no separate `<link>` is needed for
`tokens.css`. No other class has a rule: a word in a comment, in this README or in a test never becomes
one, and `styles.node.test.ts` checks that.

**What it can change on your page.** Every class it styles starts with `sb:` (the components' own, such
as `sb:px-4`) or `sb-` (the [layout classes](#layout-and-text)), so your `.container`, `.collapse` or
`.hidden` stays yours, and a rule of yours for such a name does not reach a component. It brings no
reset, styles no bare element and sets `box-sizing` only on elements that carry one of those classes.
These reach the whole page:

- **Custom properties on `:root`**: `--sb-*`, and the Tailwind theme keys the components read, such as
  `--spacing`, `--text-sm` and `--color-surface`. Nothing on your page shows them unless it reads the same name. A value you
  set yourself wins, and the components then use it: a `--spacing` of yours resizes them.
- **`color-scheme` on `:root`**, which follows the theme. With a dark system setting and no `data-theme`,
  the browser draws the page's own form controls, scrollbars and background dark. A page that has only a light look sets
  `data-theme="light"` on `<html>`, or `:root { color-scheme: light }`.
- **Names that are global in CSS**: the keyframes `sb-spin` and `sb-pulse`, Tailwind's registered
  `--tw-*` properties, and the cascade layers `theme`, `properties` and `statebloom`.

`src/host-page.browser.test.ts` loads the sheet beside a page that uses 28 common utility names as its
own classes, in Chromium, Firefox and WebKit, and compares every computed style.

The `sb:` classes are not a set of utilities for your page. Which of them exist follows the components
and changes with any release; override through the hooks below.

**Coverage caveat:** the `@source` scan covers `packages/ui/src` and `packages/view/src`
completely, but is only independently verified against `tokens.css` for the tokens `<sb-input>`
itself references. A utility whose `@theme` variable is not in `tokens.css` is not generated by
Tailwind's JIT scanner regardless of consumption path. The remedy is `tokens.css` coverage, and
`styles.css` is unaffected. The `duration-fast` and `ease-standard` motion
tokens that `button()` uses are defined in `tokens.json` (and so in `tokens.css`); `styles.node.test.ts` fails if a slice factory emits a class with no rule, or if any
named `z-*` or `shadow-*` class in either source tree has no rule.

An app running its own Tailwind build uses `@source` as documented above in "Quick start" **instead
of** also loading `styles.css`; `styles.css` is not additive for that case. Its two theme
custom-property blocks publish as `@layer theme { :where(:root), :where(:host) { ... } }`, so an
adopter's own theme value wins in every load order (see `styles.entry.css`'s header comment for the
measured cascade matrix behind that selector). `@source` is the supported, sufficient path for that
case; `styles.css` exists only for the no-Tailwind-pipeline case documented above.

### Overriding the island with plain CSS

`styles.css` declares its cascade layers first:

```css
@layer theme, statebloom.base, statebloom.components;
```

The theme tokens are in `theme`, the `box-sizing: border-box` rule of the components is in `statebloom.base`, and
every utility class is in `statebloom.components`. A rule outside any layer beats every layered
rule, whatever its specificity and whatever order the stylesheets load in. So your own plain CSS,
written against the hooks below, overrides a primitive's look without `!important`, and a `<style>`
or `<link>` before StateBloom's works as well as one after it. `examples/statebloom-island` colours
`<sb-input>`'s label this way:

```css
sb-input label {
  color: var(--sb-accent-strong);
}
```

The hooks are the parts of the rendered markup that are part of the API:

- **Your own class.** Pass `class: 'brand-cta'` and write `.brand-cta { … }`. On the island the
  class merge has nothing to do with it: your class adds a hook, and your rule supplies the look.
- **Element names**: `sb-input`, `sb-textarea`, `sb-checkbox`, `sb-switch`, `sb-slider`,
  `sb-date-picker`, `sb-tabs`, `sb-select` and the other default tags (or the tag you registered).
- **State attributes** (ADR-0008): `data-state` (`checked`, `unchecked`, `indeterminate` on
  `checkbox` and `checked`, `unchecked` on `switch`), `data-invalid`, `data-disabled`, `data-selected`,
  `data-highlighted`, `data-dragging`.
- **Part attributes**: `data-date-picker-trigger`, `data-date-picker-input`, `data-date-picker-dialog`, `data-date-picker-day` on
  `date-picker`; `data-slider-track`, `data-slider-thumb` on `slider`; `data-menu-trigger`,
  `data-menu-content`, `data-menu-item` on the menus; `data-popover-trigger`,
  `data-popover-content`, `data-tooltip-content`.
- **Custom states**, through `:state()`: `open`, `on`, `checked`, `selected`, `disabled`,
  `placeholder`, `loading`, `readonly`, `dirty`, `horizontal`, `collapsed` (`variants.css` says which
  element sets which).

`data-testid` is a test hook only. An element puts your `testId` on its control or its root. For a
part inside it, it derives `<testId>.<part>`, the part in camelCase:

| Element               | Derived test ids                                                      |
| --------------------- | --------------------------------------------------------------------- |
| `sb-checkbox-group`   | `.selectAll`                                                          |
| `sb-date-picker`      | `.input` with `text-entry`; `.startInput` and `.endInput` for a range |
| `sb-slider`           | `.lower` and `.upper`, the thumbs of a range                          |
| `sb-declarative-form` | `.hint` and `.error`, from a field's `testId`                         |

Layering costs one thing: an unlayered element rule in your page (`button { padding: 0 }`, a
site-wide `label { display: block }`) now beats the primitives' utilities too. If your page's CSS
fights the components, declare the order before both stylesheets and move that CSS into a layer
listed before StateBloom's:

```html
<style>
  @layer site, theme, statebloom;
  @import url('/site.css') layer(site);
</style>
<link rel="stylesheet" href="/statebloom/styles.css" />
```

A layer's position is fixed where its name first appears, so your statement wins over the one in
`styles.css`. Rules you add later in a layer after `statebloom`, or outside any layer, still win
over the primitives.

**No Tailwind and do not want to add `styles.css`?** Import `tokens.css` alone for
StateBloom's colour custom properties and author your own CSS against them — components render
structurally correct but unstyled beyond whatever you write.

## Before the elements are defined

Until your module has loaded and registered them, `<sb-…>` tags are plain unknown elements: popup
content you wrote shows on the page, fields written as attributes take no room, and the page jumps
when they appear. `pre-upgrade.css` is an optional stylesheet for that time:

```html
<link rel="stylesheet" href="/statebloom/pre-upgrade.css" />
```

```ts
// or, with a bundler
import '@statebloom/ui/pre-upgrade.css';
```

Load it after `styles.css` or your own Tailwind entry, and in a way that does not wait for your
JavaScript, such as a `<link>` in the page.

- It keeps room for every element you write in HTML, with its content in the markup: the fields and
  controls, `sb-avatar`, `sb-badge`, `sb-card`, `sb-progress`, `sb-side-nav`, `sb-skeleton`,
  `sb-spinner`, `sb-pagination`, `sb-resizable` and `sb-sync-status`, and `sb-callout`,
  `sb-empty-state`, `sb-error-state` and `sb-item`, whose heading, description and message it draws
  from their attributes. A button or a badge gets its height; its width depends on its text. A skeleton
  with `root-class` gets the size of its shape, and button, badge and progress with `root-class` get
  none. A `textarea` is measured from its `rows` up to 20. A long hint or error message that wraps still
  moves what is below it.
- It gives `sb-app-shell` its column where there is room. In a narrow one the links are out of sight
  behind the room of the button.
- It hides the popup content you wrote in `sb-menu`, `sb-menubar`, `sb-context-menu`, `sb-popover`,
  `sb-tooltip` and `sb-select`, and the panels of an `sb-accordion-item` without `open`. A menu or popover
  with a `popover` attribute is left to the browser, which can open it already. CSS cannot
  compare the accordion's `value` with an item's, so mark each item that starts open with `open`. It
  hides nothing else. If the element is still not defined after
  ten seconds, the content shows again.
- It draws the list you wrote in `sb-breadcrumb` and the image you wrote in `sb-avatar` as they will be.
- It keeps no room for content that a script sets: a `sb-breadcrumb` with `items`, `sb-checkbox-group`,
  `sb-command`, `sb-conflict-notice`, `sb-data-list`, `sb-declarative-form`, `sb-reject-notice`,
  `sb-sparkline`, `sb-table`,
  `sb-tabs` and `sb-virtual-list`, and on other elements the `action`, `actions`, `media`, `icon`, `marks`,
  input addons and file list that a script sets. Where you know the size, reserve it in your own
  stylesheet:

  ```css
  sb-data-list:not(:defined) {
    display: block;
    min-height: 12rem;
  }
  ```

- It has no effect on a defined element, or with JavaScript off. It needs no inline style, so
  `style-src 'self'` allows it.

The reserved sizes are those of `styles.css`. Any rule of yours that sets the same property wins.
`@statebloom/view/pre-upgrade.css` holds the rules for the `@statebloom/view` elements alone; this
package's sheet includes them.

With another tag prefix (`setTagPrefix('acme')`), write your own copy at build time and link
that file in place of the shipped one:

```js
// write-pre-upgrade.mjs: node write-pre-upgrade.mjs
import { writeFileSync } from 'node:fs';
import { preUpgradeCss } from '@statebloom/ui/pre-upgrade';

writeFileSync('public/pre-upgrade.css', preUpgradeCss('acme'));
```

An element you register under a tag of its own, such as `defineButton('app-save')`, gets no rule.

## Content Security Policy

`@statebloom/ui` works under `PAGE_POLICY` from `@statebloom/view/content-security-policy`, Trusted
Types included: every page its browser tests serve has it. Of that policy it needs what
`@statebloom/view` needs, `style-src 'self'` for `styles.css` and `pre-upgrade.css`, and `img-src` for the
pictures you give an avatar, with `data:` if they are `data:` URLs. No component writes a `style` attribute: the values that change
at runtime (slider thumb and range positions, the progress fill width) are written through the
CSSOM with `@statebloom/view`'s `styleProperties`, anchored popovers are placed through the CSSOM,
and fixed positioning comes from utility classes. The date-picker dialog (`[data-date-picker-dialog]`) takes
`position: fixed` and `margin: 0` from the `fixed` and `m-0` classes until it is placed, so load
`styles.css` or have Tailwind scan this package's sources. The package injects no `<style>`
element.

Serve `styles.css` (or your own Tailwind build) from an origin your `style-src` allows, such as
`'self'`. Loading it from a CDN (the `esm.sh` link above) needs that origin in `style-src`.

The `esm.sh` link is for prototyping. The page uses whatever the CDN serves for that URL, with the
CDN resolving any transitive imports at request time and no `integrity` check on the link. A
production page installs `@statebloom/ui` and bundles or self-hosts `styles.css`.

## Design tokens: source, structure, and generation

### `tokens.json` is the source; `tokens.css` is generated from it

The source of truth is **`@statebloom/ui/tokens.json`**, a [DTCG
2025.10](https://www.designtokens.org/TR/2025.10/format/) token artifact (colours follow the
companion [Colour Module](https://www.designtokens.org/tr/drafts/color/), which supports OKLCH
natively). `tokens.css` carries the same tokens as CSS custom properties.

`scripts/gen-ui-tokens.mjs` writes `tokens.css` from `tokens.json`; nobody edits `tokens.css` by
hand. To change a token, edit `tokens.json` and run `node scripts/gen-ui-tokens.mjs` (or
`node scripts/check-generated.mjs --write`, which runs it with the other generators).
`node scripts/check-generated.mjs`, which CI runs, regenerates the file and fails when
the committed copy differs. The script has no dependencies and reads only the DTCG types
`tokens.json` uses; anything else fails the run.

Why a portable artifact at all: CSS cannot be read by design tools, documentation generators,
native targets, or non-Tailwind consumers without bespoke parsing. It also cannot express that
`--sb-info-soft` in `:root` and `--color-info-soft` in the bridge are the _same_ token, so adding a
token to one list and forgetting the other would silently produce a utility that never compiles.

### Structure

Raw semantic custom properties live in the light-theme block (`:where(:root, [data-theme='light'],
[data-theme='system'])`), so arbitrary utilities like `bg-[color:var(--sb-surface-muted)]` resolve.
The dark, high-contrast and dark-high-contrast blocks re-declare the colour properties only, each
twice: once pinned by `data-theme`, once inside its `prefers-*` media query for an element with no
theme pinned. A
`@media print` block re-declares the light colours for every element. The generator writes all of
these blocks from one entry per token in `tokens.json`. `@theme inline` then bridges each onto a
first-class Tailwind utility, so `bg-success-strong`, `text-app-fg`, `border-border-control` and
`data-[highlighted]:bg-accent-soft` compile. `inline` is what keeps the utility pointing at the live
custom property: re-point one value, or switch `data-theme`, and every utility built on it follows.
Every property on `:root` starts with `--sb-`, so a property of your page cannot
restyle a component by accident. Tailwind's keys and the utility classes leave the prefix out
(`--sb-surface`, `--color-surface`, `bg-surface`), so the name of a token is still the name of its
utility (ADR-0008).

Elevation (`--shadow-raised`, `--shadow-sticky`, `--shadow-overlay`, `--shadow-toast`), the layer
tiers and the radii sit outside the theme columns: those are theme-independent literals. The layer
tiers, in one total order:

| Utility     | Token               | Value      | Use                                                                 |
| ----------- | ------------------- | ---------- | ------------------------------------------------------------------- |
| `z-base`    | `--z-index-base`    | 0          | Normal flow, stated explicitly                                      |
| `z-raised`  | `--z-index-raised`  | 10         | Local lift above siblings (the one-time-code input)                 |
| `z-sticky`  | `--z-index-sticky`  | 30         | Pinned page chrome (`position: sticky` headers)                     |
| `z-overlay` | `--z-index-overlay` | 50         | Popups (date-picker, select, combobox)                              |
| `z-toast`   | `--z-index-toast`   | 100        | The toast stack and the skip link                                   |
| `z-dev`     | `--z-index-dev`     | 2147483000 | Debugging overlays; `@statebloom/devtools` falls back to this value |

`pnpm run check:design-tokens` fails on a numeric `z-*` class in `packages/ui/src` or
`packages/view/src`, and on a named `z-*` or `shadow-*` class there that compiles to nothing
because no theme key backs it. `guides/design-system-tokens.md` gives the reasons for the values.

**Radii.** The steps are `--sb-radius-sm` (6px), `--sb-radius-md` (10px), `--sb-radius-lg` (16px)
and `--sb-radius-xl` (24px). The `sb-` prefix keeps them out of Tailwind's own `--radius-*` keys, so
loading `tokens.css` or `styles.css` leaves Tailwind's md and lg radius utilities at Tailwind's
values. The components use two bridged utilities: `rounded-control` (`--sb-radius-md`: buttons,
fields, menus and popups) and `rounded-surface` (`--sb-radius-lg`: cards, dialogs, drawers and
panels), with the side variants (`rounded-e-surface`, `rounded-t-surface`) where a drawer needs
them. Re-point `--sb-radius-md` or `--sb-radius-lg` on `:root` to change every component that uses
them. `--sb-radius-sm` is the corner of small boxes: badges, the key hints of a command list, the
group box of a declarative form and an empty sparkline. No component uses `--sb-radius-xl`. Reach
either with an arbitrary radius utility whose value is `var(--sb-radius-sm)` or
`var(--sb-radius-xl)`.

**Focus ring, icon stroke, scrim.** `--sb-focus-ring-width` (2px) is the width of every focus
indicator: the components draw it with `ring-focus` (a `box-shadow` ring) or `outline-focus`, the
two bridged keys `--ring-width-focus` and `--outline-width-focus`, beside the colour
`ring-focus-ring`. `--sb-icon-stroke` (2) is the stroke width of `icon()` glyphs, through the
`stroke-icon` utility (`--stroke-width-icon`); without this stylesheet an icon keeps its own
`stroke-width="2"`. Both are `:root` custom properties, so re-pointing either on `:root` changes
every component at once. A host that supplies its own `@theme` instead of `tokens.css` defines
`--ring-width-focus`, `--outline-width-focus` and `--stroke-width-icon`, or focus indicators lose
their width. The modal scrim behind `openDialog()` and `openDrawer()` is `backdrop:bg-overlay`, the
per-theme `--sb-overlay`.

**Container breakpoints.** The primitives that reflow by their own width use three container
variants: `@sb-sm:` (26rem: `dataList` columns, the full `pagination` range), `@sb-md:` (40rem: a
declarative form's action row) and `@sb-lg:` (48rem: `item`'s row). They are the Tailwind keys
`--container-sb-sm`, `--container-sb-md` and `--container-sb-lg`, literals in `@theme` because a
container query cannot read a custom property. In your own Tailwind build, redeclare them in your
`@theme` to move them; `styles.css` has them compiled in.

**Motion.** `--transition-duration-fast` (120ms, `duration-fast`), `--transition-duration-base`
(200ms, `duration-base`), `--transition-duration-slow` (300ms, `duration-slow`) and
`--ease-standard`. `MOTION_DURATION_FAST/BASE/SLOW` and `MOTION_EASE_STANDARD` of
`@statebloom/view/element` are the same values in seconds for JavaScript animation;
`tokens.node.test.ts` fails when they differ.

**Tokens no component uses.** Kept so each tone family has the same names, or for adopters:

- `--sb-neutral-soft-border`: every tone family has a `-soft-border`; the components draw the neutral
  tint without it (`badge()` explains its neutral border).
- `--sb-radius-xl`: the largest radius step (see "Radii").
- `--sb-text-soft` equals `--sb-text-muted` in the dark and both high-contrast themes; only the light
  theme sets placeholder text (`text-soft`) slightly lighter than hint text (`text-muted`).

### Token tools are optional

Style Dictionary is an **optional consumer** of `tokens.json`. StateBloom neither requires nor ships
it, and no design tool is a source of truth. The artifact is plain DTCG, so a tool that reads DTCG
colour objects in the `oklch` colour space, or something you write, can read it without StateBloom's
involvement. The package's own generator has no dependencies, so adopting such a tool stays a choice
rather than a prerequisite.

### Exporting the themes as modes (Style Dictionary)

A DTCG tool reads `$value`, which is the light theme. The dark, high-contrast and
dark-high-contrast values sit in `$extensions["app.statebloom.themes"]` (see "Vendor metadata"
below), which those tools keep but do not read. To get one mode per theme, split the file into one
DTCG file per theme first:

```js
// split-modes.mjs: node split-modes.mjs node_modules/@statebloom/ui/tokens.json
import { readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync(process.argv[2], 'utf8');
for (const mode of ['light', 'dark', 'high-contrast', 'dark-high-contrast']) {
  const tokens = JSON.parse(source, (key, node) => {
    const value = node?.$extensions?.['app.statebloom.themes']?.[mode];
    return value === undefined ? node : { ...node, $value: value };
  });
  writeFileSync(`tokens.${mode}.json`, `${JSON.stringify(tokens, null, 2)}\n`);
}
```

It writes one `tokens.<mode>.json` file for each of the four modes, with the same token names in
each. Aliases such as `{accent.strong}` stay aliases, so they resolve to the right mode's value
inside each file. Then run one Style Dictionary build per file, each with its own output selector.
This needs **Style Dictionary 5.7 or later**: earlier versions write `[object Object]` for some or all
of the values.

```js
// build-modes.mjs: node build-modes.mjs, beside the four files
import StyleDictionary from 'style-dictionary';

for (const mode of ['light', 'dark', 'high-contrast', 'dark-high-contrast']) {
  const dictionary = new StyleDictionary({
    source: [`tokens.${mode}.json`],
    platforms: {
      css: {
        transformGroup: 'css',
        files: [
          {
            destination: `tokens.${mode}.css`,
            format: 'css/variables',
            options: { selector: `[data-theme='${mode}']` },
          },
        ],
      },
    },
  });
  await dictionary.buildAllPlatforms();
}
```

Style Dictionary builds each name from the full token path, so `structural.app-bg` becomes
`--structural-app-bg` where `tokens.css` has `--sb-app-bg`. Its `css` transforms write colours as sRGB
hex. Some colours of the high-contrast theme, `accent.strong` among them, are outside sRGB, and
those are clipped to the nearest value each channel allows.

### Vendor metadata

Tokens carry `$extensions` under two `app.statebloom.*` keys.

`app.statebloom.tailwind` describes how a group maps to CSS. It appears **only on exceptions** to the
default convention:

| Field            | Meaning                                                | Used by                                                |
| ---------------- | ------------------------------------------------------ | ------------------------------------------------------ |
| `prefix: false`  | the group contributes no name segment                  | `structural` (`--sb-app-bg`)                           |
| `bridge: false`  | emit no `@theme inline` utility                        | `sb-radius`, `focus`, `icon` (bridged by an alias)     |
| `rootVar: false` | emit no `:root` custom property                        | `danger`, `radius` and other bridge-only groups        |
| `theme: true`    | emit a literal in `@theme` and nothing on `:root`      | `typography`, `motion`, `container`, `shadow`, `layer` |
| `follow: true`   | on one alias token: emit a `var(--<target>)` reference | `structural.focus-ring`                                |

The bridge-only groups besides `danger` and `radius` are `ring-width`, `outline-width` and
`stroke-width`. `follow: true` is the one field set on a token rather than a group. Its custom
property is `var()` of its alias target in every theme block, so an override of the target moves it
too (`--sb-focus-ring: var(--sb-accent-strong)`). Any other
alias on `:root` is written as a copy of its target's value.

A bridged colour gets Tailwind's `--color-*` key (`--color-accent-soft: var(--sb-accent-soft)`). Any
other bridged token is a `rootVar: false` alias whose own name is the Tailwind key, pointing at its
target's custom property (`radius.control` gives `--radius-control: var(--sb-radius-md)`).

`app.statebloom.themes` carries the colour token's `dark`, `high-contrast` and
`dark-high-contrast` values (`$value` is `light`). Every literal colour token must carry all three
(the generator fails otherwise), so a dark theme can never silently show a light colour. Aliases
(`focus-ring`, `danger`) carry none and
follow their target into every theme. Only colours vary per theme; the generator rejects the
extension on any other type.

Other tools can ignore both safely: the DTCG spec requires implementations to _preserve_
extensions they do not understand. A tool that ignores `app.statebloom.themes` sees the light theme.

## Every control needs a name

A form control takes it from `label` (with `hide-label` to hide it), `labelledby`, a `<label>`
outside it, or the authored control's own label. A button takes it from its `label` or its content.
`tabs()` asks for a `label` or a `labelledby`, since no `<label>` can name the tablist, and `slider()`
asks for one of the two as well. A development build warns about a control without a name (SB405); see
[Name every control](../view/README.md#name-every-control).

## Text the elements bring themselves

The close button of a dialog, "Previous page" or "Loading" are in English until you translate them. The
[message catalog of `@statebloom/view`](../view/README.md#translating-built-in-text) holds the text of
both packages. Take its type from here, and `tsc` reports every message that is missing:

```ts
import { provideMessages } from '@statebloom/view/messages';
import type { MessageCatalog } from '@statebloom/ui/messages';

const de: Pick<MessageCatalog, 'pagination' | 'spinner'> = {
  pagination: {
    compactPage: (page, pageCount) => `Seite ${page} von ${pageCount}`,
    label: 'Seitennavigation',
    next: 'Weiter',
    nextPage: 'Weiter zur nächsten Seite',
    page: (page) => `Seite ${page}`,
    previous: 'Zurück',
    previousPage: 'Zurück zur vorigen Seite',
  },
  spinner: { label: 'Wird geladen' },
};
provideMessages((locale) => (locale === 'de' ? de : undefined));
```

[`messages.de.test.support.ts`](./src/messages.de.test.support.ts) is a complete translation, checked
with every build and not published. For one element, set its `messages` property, or the `messages`
option of the function: `pagination({ messages: { next: 'Older' }, … })`.

## Icons: your glyphs or the built-in ones

An application registers no icon for this package. `avatar` draws a `User` icon, and `date-picker`
draws `Calendar`, `ArrowLeft` and `ArrowRight`. Each has a glyph of its own for them. To use yours,
register the name with `registerIcons` (from `@statebloom/view`) before the element draws, once at
boot:

```ts
import { registerIcons, svg } from '@statebloom/view';

registerIcons({ User: svg`<path d="…" />` });
```

Register your own `ArrowLeft` and `ArrowRight` as directional entries
(`{ fragment, directional: true }`), so the date-picker's month chevrons mirror under right-to-left.

## `date-picker`: the calendar dialog

The calendar popup is a `role="dialog"` with `aria-modal="true"`, as in the WAI-ARIA Date Picker
Dialog pattern. Keyboard focus stays inside it while it is open:

- **Tab and Shift+Tab cycle through its controls and wrap.** The picker moves focus itself on every
  press, so this holds whichever controls the platform's Tab would reach (Safari's Tab with macOS
  keyboard navigation off skips buttons; inside the calendar it reaches them, as Option+Tab does).
  Tab from the last control (Clear, or the last preset in range mode) moves to the first (Previous
  month), and Shift+Tab from the first moves to the last. A Tab pressed
  with nothing focused, for example after a click on the month heading, enters the dialog instead
  of the page.
- **Escape closes it wherever focus is.** The listener is on `document` while the dialog is open, so
  it also works after a click on the dialog's text left focus on `<body>`. Focus returns to the
  trigger. In a popover, a dialog or a drawer it closes the calendar alone, and the next Escape closes the
  layer around it. An Escape pressed while focus is on an unrelated control outside the picker is left alone.
- **Focus that reaches an element outside the picker closes it** without moving focus, for example
  a script focusing another field. A press outside closes it as before.

The page behind the dialog is not made `inert`.

Each day is a focusable `gridcell` (`[data-date-picker-day]`), as in the APG example. Today has
`aria-current="date"`, a day outside `min`/`max` has `aria-disabled="true"`, and the selected day is
`aria-selected`. A range grid is `aria-multiselectable` and every day from start to end is
`aria-selected`; `data-selected` marks the two ends and `data-in-range` the days between.

**The months are those of the locale.** The picker shows the calendar that
`new Intl.DateTimeFormat(locale).resolvedOptions().calendar` names: Persian months for `fa-IR`, Buddhist
years for `th-TH`. The heading, the day numbers, the labels, the date on the trigger, the steps by month
and year and the default "This month" all use it, with the digits of the locale. A step into a shorter
month takes its last day, and a year step from a leap month takes the month of the same name
(Hebrew Adar I to Adar). For another calendar, name it in the locale: `fa-IR-u-ca-gregory` keeps the
language and shows Gregorian months. Browsers do not agree on every default: `ar-SA` is Islamic in
WebKit and Gregorian in Chromium and Firefox, so name the calendar where it matters.

`value`, `min`, `max`, the presets you pass and the submitted text stay Gregorian `YYYY-MM-DD` in every
locale.

An `invalid` picker-only trigger is a button, so it takes no `aria-invalid`. It renders
`errorMessage` under itself (`[data-date-picker-error]`) and is described by it, after any `describedby`.
With no `errorMessage` it is described by the visually hidden `invalidValue` message ("Invalid").

## `date-picker`: sizes

`size` (`sm`, `md` or `lg`, default `md`) sets the height, inline padding and type size of the
trigger button, or in text-entry mode of the field(s) and the calendar button beside them. The steps
are `input`'s: 32px, 40px and 48px, with 16px type below the `md` breakpoint (see "Text-entry
controls are 16px below the `md` breakpoint"), so a date picker in a row of inputs lines up. The
trigger button and the calendar button use a height floor (`min-h-*`), so a wrapped value grows them
instead of clipping. The text field has the same minimum. The calendar popup does not change size.

## `date-picker`: direct text entry

`date-picker` is picker-only by default. The attribute **`text-entry`** adds a real
`<input type="text">` beside an icon-only calendar trigger, for users who already know the date
and should not have to navigate a calendar to enter it. This section describes single-date mode;
range mode is described in the next section, and the parsing and rejection contract below applies
to both.

**Accepted formats.** The field accepts **`YYYY-MM-DD`**, which is the string the control commits,
and the all-numeric date in the order `locale` writes it: `20/06/2026` for `fr-FR`, `6/20/2026` for
`en-US`, `20.06.2026` for `de-DE`. The separator can be any punctuation or space, the year needs four
digits, and the day must exist in the month. Any Unicode decimal digits count as their ASCII digits
(Arabic-Indic, Devanagari, full-width), so `٢٠٢٦-٠٦-٢٠` and `٢٠/٠٦/٢٠٢٦` (`ar-EG`) are read. With no
`locale`, `messageLocale` of the message catalog, or the runtime default locale
(`new Intl.DateTimeFormat().resolvedOptions().locale`, resolved once) while that is not set, is used
for the typed order, the calendar, the month and day names and the first day of the week alike. The
default hint and placeholder name `YYYY-MM-DD`; set the messages `formatHint` and `placeholder` to name
the locale's own order. The hint
(`[data-date-picker-hint]`) is always visible and wired into the field's `aria-describedby`, alongside any
error id, through [`composeDescribedBy`](./src/aria.ts), so a hint and an error are announced
together and neither silently replaces the other.

**Another calendar.** `YYYY-MM-DD` is Gregorian in every locale. The numeric date is in the calendar of the
locale: `1404/10/25` for `fa-IR` and `15/1/2569` for `th-TH` are both `2026-01-15`. After the commit the
field shows the value, `2026-01-15`. A year is never read as one of the wrong calendar. A numeric date
whose year is within 200 years of the present Gregorian one is refused (`2026/01/15` for `fa-IR`), and so is a
`YYYY-MM-DD` whose year is that near to the present only in the locale's calendar (`1404-10-25`). The year
needs as many digits as the present one has in that calendar, and at least three. Some calendars
therefore read `YYYY-MM-DD` only: the Japanese one, whose years start again with each era; the Chinese,
Ethiopic and Indian ones, whose years are too near to the Gregorian ones; and the Hebrew one, whose months
have names and no agreed numbers. The `parse` hook can read more.

**The order comes from the locale, never from a guess.** `03/04/2026` is March 4 in `en-US` and 4
March in `en-GB`. The field reads it the way its `locale` writes it, taken from the
`Intl.DateTimeFormat` parts for that locale, so no per-locale table is kept in the package. A date
that does not exist in that order (`06/20/2026` in `fr-FR`) is rejected like any other bad input
rather than read the other way round. Text with letters (`20 juin 2026`), a two-digit year and
anything with a missing part are rejected. `new Date(someString)` is never called anywhere in this
primitive: its handling of non-ISO strings is implementation-defined, so it produces silent wrong
dates.

**`parse` reads any other format.** Set the property `parse`, a `(text) => Date | null`, to read the text yourself.
It replaces the built-in reading, so `YYYY-MM-DD` is accepted only if the hook accepts it. It
receives the trimmed text; return `null` to reject. The `Date` is read in the local time zone, as
`new Date(2026, 5, 20)` is, so do not return `new Date('2026-06-20')`, which is UTC midnight and
reads as the day before in time zones west of Greenwich. An invalid `Date` rejects. `min`, `max`, the
rejection message and the commit path are the same as for typed text without the hook. The hook is not asked
about the `YYYY-MM-DD` text the picker wrote itself: a field the user has not changed keeps its date, also
when the other end of a range is edited.

**Messages in the user's language.** They are the `datePicker` group of the
[message catalog](#text-the-elements-bring-themselves), and the `messages` property sets them for one
picker. `outOfRange` is a function `({ max, min }) => string` that receives the bounds already formatted
for `locale` (`null` for a bound that is not set), for a sentence that names the dates. In range mode
`rangeSelected(start, end)` does the same for the committed-range announcement.

**A refusal does not take a click.** The message moves what is below the field. When a mouse press took the
focus, on a Send button for example, the message appears after its click. The form is invalid at once.

**Rejection is calm and never lossy.** Unparseable, incomplete, ambiguous, impossible
(`2026-02-30`, checked against the real days-in-month, never rolled forward to March 2), and
out-of-`min`/`max` input all raise an inline `role="alert"` message (`[data-date-picker-error]`), set
`aria-invalid="true"`, commit nothing, and **leave the typed text in the field** for the user to
correct. The error is raised on commit (Enter, or leaving the field), never keystroke by keystroke,
and is retracted as soon as the user resumes typing. Enter inside a `<form>` commits in place and,
once the text is accepted (or the field is empty or unchanged), presses the form's first submit button,
as Enter does in any other text field: a disabled or loading one submits nothing. A rejected entry keeps
the form from submitting. The range fields do the same.

**Typed text survives a render that did not change the value.** Writing the `value` the picker already
has, as `datePicker()` does on every render, keeps unfinished text, and any rejection and its message,
so the next blur or Enter still commits what the field shows. A _different_ `value`, a form reset or
another `mode` replaces it.

**One value contract.** Typed entry and calendar selection funnel through the same internal commit,
so `value` is the same `YYYY-MM-DD` text (or `''` on clear) and a `change` listener cannot tell the two
routes apart by the value. After a picked day, a preset or Clear, the calendar is closed and focus is back
on the button when `input` and `change` fire. Typed text leaves the focus where the user put it: Enter
closes an open calendar and stays in the field, and leaving the picker closes it too.

**Optional bounds.** `min`/`max` (both inclusive, both `YYYY-MM-DD`) are enforced on _both_ routes:
typed entry rejects an out-of-window date inline, and out-of-window calendar days render
`aria-disabled="true"` + `data-disabled` and refuse to commit. They are absent by default: this
primitive imposes no window of its own. They apply in **range mode too** (decision 5, below):
both endpoints must be in the window.
When `min` or `max` changes, a typed date that was refused for them is read again: one that fits now is
committed and reported with `input` and `change`.

**Opt-in.** Without `text-entry` only the calendar trigger renders. With it, `focus()` and a click on
the label go to the `<input>` and not to the trigger, and `aria-invalid` is set on the field.

## `date-picker`: typed entry in range mode

`mode="range"` takes `text-entry` too. Its `value` is the pair `[start, end]`, in order, or `['', '']` for
none; the attributes `value-start` and `value-end` set its default. Everything above
holds: the same accepted formats and `parse` hook, no locale guessing, no `new Date(nonIsoString)`,
calm rejection that never rewrites what the user typed. What follows is what range mode decides on
top.

**Decision 1: two fields.** A single field needs a separator, and a separator is a
_parsing_ rule: a second ambiguity stacked on the date format, which one unambiguous reading per
field avoids. Two `<input>`s (`start-label` / `end-label`, default "Start" / "End")
reuse the same parser per endpoint and add **no** new parsing surface. They also give each endpoint
its own `aria-describedby` and error slot, so a rejection names the endpoint at fault instead of
leaving the user to work out which half of one string was wrong. The costs are accepted: two
controls instead of one, and a "clear" that means both fields empty. The pair sits in a `role="group"`
with the name of the picker, with one shared format hint (both endpoints take the same format).

**Decision 2: no separator, by construction.** Each candidate fails on its own terms: `-` is already
the intra-date separator, so `2026-06-20-2026-06-26` is ambiguous at the character level; `–` is
typographically right but cannot be typed on an ordinary keyboard; `..` is unambiguous but obscure
enough to need teaching; `to` is readable but locale-shaped, and a **parsing** token that must be
localized is worse than a display string that must be: get the translation wrong and input silently
stops parsing.

**Decision 3: a partial range never commits.** `value` is two
dates or none, never an open-ended range. The two-click calendar flow cannot express an
open-ended range at all, so a value shape only _one_ route can produce would break the shared commit
path. A half-entered range gets no error: leaving the start field with the end still empty commits
nothing **and says nothing**; an explicit commit (Enter) names the missing endpoint
(the `incompleteRange` message). From the first edit on, the picker is invalid with that same message while one
field is empty and the other is not, so a form does not submit a range the fields no longer show. An
endpoint that is present but unparseable is flagged either way, since
it is wrong regardless of what the other field holds. The two routes interoperate: a
typed-but-incomplete start **seeds the calendar's in-progress anchor**, so typing the start and
clicking one day finishes the range; symmetrically, a first calendar click fills the start field.

**Decision 4: a reversed typed range is rejected.** The calendar swaps; typed text does
not. A two-click pick carries no ordering intent: which day is clicked first is an artifact of hand
movement, there is no text to rewrite, and the resulting range is shaded in front of the user as it
commits. Typed text asserts an order: the user wrote one value into a box labelled "Start" and
another into one labelled "End". Swapping them would rewrite visible text the user authored, the
same silent substitution this primitive refuses everywhere else. So a reversed pair raises a
pair-level `role="alert"` (the `reversedRange` message) that describes both fields, commits nothing, and
leaves both strings exactly as typed. The rule, **the swap follows the gesture that supplies the
second endpoint**, also settles the mixed case: a typed start completed by a calendar click swaps,
because a click is a click. Accept-and-normalize with a live announcement is not used: it still
rewrites the user's text, and spends an interruption on a one-keystroke fix.

**Decision 5: `min`/`max` apply in range mode.** Both endpoints must be in bounds, on both routes,
and the calendar's `aria-disabled` day rendering applies as in single mode. Presets follow the same rule: a preset whose start or end is outside
`min`/`max` renders `aria-disabled="true"` + `data-disabled` and commits nothing.

**A cancelled re-pick changes nothing.** The first calendar click of a new range only sets the
pending anchor; the committed range stays on the trigger, in the typed fields and in the form value
until the second click replaces it. Escape or an outside click discards the anchor and the committed
range is exactly as it was. While the anchor is pending the start field shows it and the end field
is empty.

**A committed range is announced.** Every route that commits a range (two calendar clicks, a preset,
typed entry) speaks "Selected range: Saturday, June 20, 2026 to Wednesday, June 24, 2026" through
the shared announcer, because the dialog's own live region leaves the page when the dialog closes.
The `rangeSelected` message has the wording; it receives the endpoints already formatted for `locale`.

## The members every form control has

`sb-checkbox`, `sb-checkbox-group`, `sb-switch`, `sb-input`, `sb-textarea`, `sb-otp-input`,
`sb-file-input`, `sb-number-input`, `sb-slider`, `sb-date-picker`, `sb-declarative-form`, and `sb-combobox`, `sb-select` and
`sb-radio-group` of `@statebloom/view`, have the members of a native form control:

| Member                                                                                                               | Meaning                                                                            |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `value` and `defaultValue`                                                                                           | the current value, and what `form.reset()` restores                                |
| `checked` and `defaultChecked`                                                                                       | the same for `sb-checkbox` and `sb-switch`, where `value` is what the form submits |
| `name`, `required`, `disabled`                                                                                       | reflect the attributes                                                             |
| `form`, `labels`, `type`                                                                                             | read only; `type` only where a native control has one                              |
| `validity`, `validationMessage`, `willValidate`, `checkValidity()`, `reportValidity()`, `setCustomValidity(message)` | constraint validation                                                              |

- **A write takes effect in the same call.** After `slider.value = 40`, `new FormData(form)` and
  `form.checkValidity()` are right on the next line. It fires no event, calls no callback, and
  leaves the default alone.
- **The default shows until something changes the value.** Set `defaultValue` or `defaultChecked` for
  a starting value that a reset returns to.
- **`value` has the control's own type.** It is a number for `sb-slider`, or `[lower, upper]` for a
  range; a number or `null` for `sb-number-input`; `YYYY-MM-DD` for `sb-date-picker`, or `[start, end]` for a range; the array of the
  checked values for `sb-checkbox-group`; and the draft as JSON for `sb-declarative-form`.
- **`required`** makes the form invalid with `valueMissing` while there is no value. A slider always
  has one. In a `sb-declarative-form`, `parse` decides.
- **A slider's user chooses steps counted from `min`**, by pointer and by key, as in a native range input. With a
  `max` between two steps the last one below it is the largest choice. A value written from code can lie
  between two steps.
- **A slider moves a value into `min` and `max`**, and a date picker and a number field keep a value outside
  them and report `rangeUnderflow` or `rangeOverflow`, as the native controls do.
- **With a native control you wrote inside the tag**, such as an `<input>` in `<sb-input>`, these members read and write that control. It submits and validates itself, and the
  element submits nothing.
- **Back and a restored session.** The element takes back the value it held. Firefox can give an element
  the state of another one on a page that renders its controls with a script. The element ignores such
  a state and shows its default.

`formControl()` from `@statebloom/view/forms` gives your own element the same members.

## `date-picker` and `slider`: native form participation

Both elements are form-associated (`static formAssociated = true`): the host element submits the
control's value through `ElementInternals`, so it reaches `new FormData(form)` and a native
`<form method=post>` submission, like `checkbox` and `input`. The value is the raw string
the native counterpart submits (`<input type="date">`, `<input type="range">`), never JSON.

- **The name.** The entries take the `name` of the element. Changing it renames them at once. Without a
  name the control contributes nothing.
- **A range** has no single native counterpart, so it submits two entries, as two native fields
  would: `{name}-start` and `{name}-end` for a date range, `{name}-lower` and `{name}-upper` for a
  range slider.

What each control submits. One that is disabled, by its `disabled` attribute or a
`<fieldset disabled>`, submits nothing. `select` and `radio-group` also submit a value only while an
enabled item carries it, as native options and radios do; `value` and `values` keep what was written.

| Control                                | Options        | Entries in `new FormData(form)`                                   |
| -------------------------------------- | -------------- | ----------------------------------------------------------------- |
| `date-picker`                          | single         | `name` = the committed `YYYY-MM-DD`, or `''` while empty          |
| `date-picker`                          | `mode="range"` | `name-start` and `name-end` = `YYYY-MM-DD`, each `''` while unset |
| `slider`                               | single         | `name` = the value as a number string (`20`, `0.5`)               |
| `slider`                               | `mode="range"` | `name-lower` and `name-upper` = number strings                    |
| `select` (`@statebloom/view/overlays`) | single         | `name` = the selected value; none while nothing is selected       |
| `select` (`@statebloom/view/overlays`) | `multiple`     | one `name` entry per selected value; none when `name` is empty    |
| `radio-group` (`@statebloom/view`)     | (none)         | `name` = the checked radio's value; none while nothing is checked |
| `input`, `textarea`, `otp-input`       | (any)          | `name` = the typed string, `''` when empty (see below)            |
| `number-input`                         | (any)          | `name` = the number as plain text (`1234.5`), `''` without one    |
| `file-input`                           | (any)          | one `name` entry per file, with its own name; none without a file |

- **A `multiple` select needs a name.** It submits nothing when its `name` is absent or empty, as the
  platform does for every control. Renaming or removing its `name`, or toggling `multiple`, rebuilds
  its submitted entries at once.
- **Committed value only.** With `text-entry` the typed fields carry no `name`; the host
  submits the committed value, so text the picker rejected (`2026-02-30`) is never posted. A rejected
  entry also marks the element invalid through `setValidity` (a custom error carrying the same inline
  message, anchored on the field), so native constraint validation blocks the submit until the field is
  corrected. So does a range with a date in one field and nothing in the other, which shows no inline
  message until Enter.
- **Current in the listener.** When `input` or `change` fires, the form already holds the reported value
  and validity, so saving or submitting the form from the listener sends what it reports. A `value` written
  there wins over the edit that raised it.
- **Reset.** `form.reset()` restores `defaultValue` and drops a typed draft and its error, a pending range
  anchor and an open calendar. No event fires. A host that keeps its own copy of the value listens for the
  form's `reset` event.
- **Restore.** When the browser restores a page's form state (Back/Forward, session restore),
  `date-picker`, `slider` and `select` take back the value they held, including while disabled. No event fires. A malformed value, one of the other mode, or a date outside `min`/`max`
  is ignored; a slider value is moved into them. A reset still returns to the default. A restored `select` value that
  no enabled item carries is kept but not submitted.
- **Disabled.** A `<fieldset disabled>` ancestor disables the control exactly like
  its own `disabled` (the calendar closes, a drag ends), and it submits nothing.

## `autocomplete`: the purpose of a field

`input`, `number-input`, `textarea`, the typed field(s) of `date-picker` and the `input`, `number`, `select` and
`textarea` fields of `DeclarativeFormElement` take `autocomplete`, forwarded to the native
attribute. Set it on every field that asks for information about the user, so the browser can fill
it and assistive technology can identify it (WCAG 2.2 SC 1.3.5). The type, `AutocompleteToken`, is
the whole WHATWG autofill grammar:

```html
<sb-input label="Street" autocomplete="shipping address-line1"></sb-input>
<sb-date-picker label="Date of birth" autocomplete="bday" text-entry></sb-date-picker>
<sb-input label="Phone" type="tel" autocomplete="section-gift billing work tel"></sb-input>
```

`date-picker` and `number-input` default to `'off'`; the others omit the attribute.

## `input`: max length, focus, and ids

**`maxLength` is supported**. `@statebloom/view`'s sibling form primitive `DeclarativeField`
(`kind: 'input'`) carries `maxLength` as a plain presentational affordance too. Native `maxlength` is
a **hard input truncation** (the browser refuses the keystroke), which prevents an impossible value
from being typed. It emits no message, sets no `:invalid`, and produces no submit-time feedback, so
it is not validation in the contract-first sense; the authoritative constraint belongs in the
consumer's schema, and this attribute is the DOM's echo of it. **Authoring rule: always pair
`maxLength` with a `hint` naming the limit**: a silently swallowed keystroke with no explanation is a
known accessibility complaint, and `hint` is the persistent `aria-describedby`-wired channel that
answers it. Documented and unenforced, matching the `invalid` + `errorMessage` pairing.

**`required` is visible.** `required` on `input`, `textarea`, `otp-input` and `file-input` sets the native
`required` attribute and adds an `aria-hidden` ` *` inside the `<label>` (the marker `field()` in
`@statebloom/view/forms` renders), so sighted users see which fields are required before a failed
submit. Assistive tech hears "required" from the control itself. `checkbox` and `switch`
take `required` too, and also `invalid` and `errorMessage`, which work as on `input`. A checkbox you wrote
yourself carries its own `required` and validates itself. Because the control they render
is a `<button role="checkbox">` or `role="switch"`, which has no native `required`, the host
reports `valueMissing` through `ElementInternals` while the control is off (`aria-required` is set on
the control): `form.checkValidity()` is false, and a native submit is blocked and focuses it.

**Text-entry controls are 16px below the `md` breakpoint.** iOS Safari zooms the page when a focused
text field computes under 16px, so `input`, `otp-input`, `textarea`, the `date-picker` trigger and
entry fields, `combobox`, and `formClasses.input`/`select`/`textarea` use `text-base md:text-sm`:
16px on narrow viewports and 14px from `md` up. A `class` override that sets its own text size
replaces the narrow-viewport size, so keep it at 16px or larger on touch devices.

**`focus()`, `autofocus` and a click on an outside `<label for>` reach the inner field.** The tag itself
has no `tabindex`. Use `autofocus` with care: focus on load moves a screen reader past the headings and
errors that explain the form (WCAG 3.2.1). Calling `focus()` after a failed submit or a deliberate step
change is the better moment.

`focus()` works the same way on `sb-textarea`, `sb-otp-input`, `sb-slider` (the first thumb),
`sb-date-picker` (the text field, or the trigger button without `text-entry`) and
`sb-declarative-form` (the first enabled control). Clicking a slider's label, or a picker-only date
picker's label, focuses that same target; a click on the label of a text-entry date picker already
did, through `for`.

**Adding or removing an addon keeps focus.** `prefixAddon` and `suffixAddon` render into slots of one
template, so the `<input>` is the same node whether or not an addon is configured. A clear button
that appears on the first keystroke, or an icon that comes and goes, no longer replaces the focused
input and drops the caret. The wrapper `<div>` around the `<input>` is always present; without an
addon it carries no classes and the `<input>` keeps its own border.

**An `id` goes on the tag.** The generated id of the inner field (`sb-input-{n}`) is internal wiring for
`<label for>` and `aria-describedby`; one id for both would be a duplicate. Find the field in a test by
`test-id`, by `name`, or by its accessible name.

## A starting value or a driven one

`defaultValue` starts a field and `value` drives it, as on the native controls:

```ts
input({ label: 'Name', defaultValue: user.name });
input({ label: 'Search', value: query(), onInput: (text) => query.set(text) });
```

- **`defaultValue`** (the `value` attribute in HTML) shows until the user types, and again after a form
  reset. A render that changes other options, such as the `type` of a password field with a Show button,
  leaves the typed text alone.
- **`value`** always replaces what the field shows. A function such as `input()` writes it on every
  render, so an edit the host did not accept is undone. In plain DOM code, `el.value = ''` clears the
  field.
- React skips a property whose value did not change, so `value` on the tag cannot reject an edit there.
  Write the `<input>` inside the tag for that: React controls it like any other.

`checked` and `defaultChecked` work the same way on a switch.

## `otp-input`: the value and `length`

`value` holds digits only and at most `length` of them (default 6), whatever was typed, pasted or written.
Write `value = ''` to clear the code, for example after a refused one. In a template, pass `value` and take
the code from `onInput` to drive the field; without `value` a render leaves the typed code alone. A smaller
`length` trims the code, so the element never submits more digits than it has boxes.

A code with fewer digits than `length` is invalid (`validity.patternMismatch`), so the browser does not submit
the form. An empty field is valid unless it is `required`.

## `file-input`: files, limits and progress

With an `<input>` of your own, put its label beside it and tie the two with `for` and `id`:

```html
<sb-file-input hint="PDF, up to 5 MB each" max-size="5000000">
  <label for="docs">Attachments</label>
  <input type="file" id="docs" name="docs" accept=".pdf" multiple />
</sb-file-input>
```

An `<input>` inside its `<label>` works too. Or let the element render the field:

```ts
fileInput({
  accept: '.pdf,image/*',
  fileStates: states(),
  hint: 'PDF or images, up to 3 files of 5 MB. You can drop them here.',
  label: 'Attachments',
  maxFiles: 3,
  maxSize: 5_000_000,
  multiple: true,
  onChange: (files) => send(files),
});
```

- **`files`** takes the place of `value`. It is an array of the browser's `File` objects, in the order of
  the list. It has no attribute and no default, so a form reset empties it. A function such as
  `fileInput()` writes it on every render while you pass it.
- **Adding.** With `multiple`, a second choice and a drop add to the list, and a file that is there already
  is not added twice. Without it, the new file replaces the old one.
- **Limits.** `accept`, `max-size` (bytes) and `max-files` give each file that breaks one a message with its
  name and the limit, however it came in. The file stays in the list and the field is invalid until it is
  removed. A dropped folder is refused with a message. Without `multiple` the limit is one file. `accept`
  takes extensions (`.pdf`) and types (`image/png`, `image/*`, or `*/*` for any file). As in a browser, any
  other entry, such as `pdf` without the dot, has no effect.
- **The server must check every file again.** The limits help the user and protect nothing. The type the
  browser reports comes from the ending of the name.
- **Sending.** A form needs `method="post"` and `enctype="multipart/form-data"`; without the second one the
  server gets the names alone. To send the files yourself, take them from `onChange` and report back with
  `fileStates`, a `Map` from a `File` to `{ status: 'uploading', progress: 40 }`, `{ status: 'done' }` or
  `{ status: 'error', message }`. Write a new `Map` for each change. The element shows the state and
  announces the start, the end and a failure once. It sends nothing itself. A file the user removes is gone
  from `files` in the next `change`: stop its upload there.
- **Names.** A file name is text from someone else. It is shown as text, with `[U+202E]` in place of a
  character that is invisible or turns the direction of the text, and submitted unchanged.
- **Previews.** There are none. The page policy blocks `blob:` addresses, so an application that shows
  previews adds `blob:` to its `img-src`.
- **A drop beside the field** makes the browser open the file and leave the page, as it does anywhere on a
  page. Cancel `dragover` and `drop` on the document if that would lose work.
- **Your own `<input>`.** The element writes its files when the user drops or removes one, and fires `input`
  and `change` from it, since the browser does not. A script that empties the input itself fires nothing
  either: write `files = []` on the tag instead, and set an error of your own with `setCustomValidity()` on
  the tag. An empty `<input>` submits an entry with an empty file, as in plain HTML. The attribute form
  submits none.
- **The button** is the browser's, so its text is in the language of the browser and not in the catalog.
- **After Back** the list shows what the form would submit. All three browsers choose the files of your own
  `<input>` again. Only Chromium does it for the attribute form.

## `number-input`: reading and writing a number

```ts
numberInput({
  formatOptions: { currency: 'EUR', style: 'currency' },
  label: 'Budget',
  min: 0,
  onChange: (budget) => save(budget),
});
```

- **`value`** is a number, or `null` for an empty field. The `value` attribute and the form use plain text
  (`1234.5`) in every locale. The field shows the number in the locale's format. While the user is in it, the
  group separators are left out, so that a digit can be added or removed anywhere: `1,234.5` becomes `1234.5`.
- **Locale.** `locale`, else `messageLocale` of the message catalog, else the browser's, as for the date picker.
- **Reading is strict.** The field refuses a text that is not clearly one number. In English `1,234` is
  1234 and `1,5` is refused; in German `1,5` is one and a half and `1.5` is refused. A group separator is
  read only where the locale writes one, and it can always be left out. Spanish and Italian write 1234 without
  a separator, so `1.234` is refused there. `1e3`, `5.` and more digits than a number holds are refused too.
- **Refused text** stays in the field. `value` is `null`, `validity.badInput` is true, and leaving the field
  shows the `notANumber` message. Once the page calls `setCustomValidity()`, showing a message is up to the page.
- **`step`** makes numbers between two steps invalid. Without it any number is valid, and the arrow keys and
  buttons change the number by 1. Page Up and Page Down use `large-step`, by default ten steps. The steps are
  counted from `min`, or from 0.
- **Limits** do not change the number. One outside `min`, `max` or `step` is kept, and `validity` has the
  message. State the limits in `hint`.
- **`formatOptions`** are those of `Intl.NumberFormat`. A currency, a unit or a percent sign can be typed or
  left out. With `style: 'percent'` a typed `25` is 0.25. A format that would round a number, shorten it or
  hide its sign is not used for that number: the field shows it in full.
- **Keys.** Home, End and Shift with an arrow key edit the text, as in any text field. The wheel scrolls the page.
- **The buttons** are not in the Tab order, since the arrow keys do the same. Their names contain the label of
  the field, so a test that looks for a label finds three elements: ask for the role `spinbutton`.
- **For amounts only.** A number loses zeros in front and digits after about the 15th. Use `sb-input` with
  `inputmode="numeric"` for a card number, a code or a year.
- **Not tested with a screen reader yet**, on a computer or on a phone. The role `spinbutton` is on a text field,
  as in the pattern of the ARIA Authoring Practices Guide. What NVDA, VoiceOver and TalkBack say was not tried.
- **On-screen keyboard.** A phone shows its keyboard for decimals only with a `min` of 0 or more, because that
  keyboard may have no minus sign. This was not tried on a phone.

`<input type="number">` inside `sb-input` stays possible. The browser then decides what it reads: in Chromium and
WebKit a typed `1,5` becomes 15 without an error, and in Chromium the wheel can change the value of the
focused field.

## `input`, `otp-input` and `textarea`: what a form submits

These elements put the raw string in `new FormData(form)`, like a native text control: the typed text
for `input` and `textarea`, the code for `otp-input`. An empty value is an entry with an empty
string. A disabled control contributes nothing.

The tag submits under its `name`, and the field it renders has no name of its own. A field you wrote inside
an `sb-input` or `sb-textarea` submits itself, and the tag submits nothing.

## Passwords, one-time codes and card numbers are empty after Back

When the user goes Back, the browser fills in the form fields of the page again. These fields are empty
instead, in Chromium, Firefox and WebKit:

- `input` with `type="password"`;
- `input`, `number-input`, `textarea` and `date-picker` with an `autocomplete` value that contains
  `current-password`, `new-password`, `one-time-code`, `cc-number` or `cc-csc`, alone or in a longer
  value such as `section-login current-password`;
- `otp-input`, always;
- a `DeclarativeFormElement` field with one of those `autocomplete` tokens. The other fields of
  the same form are still restored.

The value is still submitted, so a password reaches `new FormData(form)` as before. The element gives
the browser no state to restore for such a field, and ignores one stored before the field became a
secret. Chromium also keeps the text of the `<input>` inside by itself and puts it back while the page
loads. The element then writes its own value over it, so the field shows what the form submits.

The secret is latched: once its options have made an `input` a secret, it stays one for the
element's lifetime, and so do a `textarea` and a `date-picker`. A field behind a show/hide-password toggle therefore stays
unrestorable while revealed as `type="text"`, with or without a credential `autocomplete`, and a field
reused as plain text after it was a password never restores.

### Keep secrets out of the browser's session files

An empty field does not mean that the browser kept nothing. Chromium and Firefox write the value a control
submits to the session files of the profile, on disk. To keep it out, set `autocomplete="off"` on the form
that holds a secret field:

```html
<form autocomplete="off" method="post">
  <sb-input label="Card number" name="card" autocomplete="cc-number"></sb-input>
</form>
```

- **Other fields of that form.** Chromium and WebKit do not restore them either, and a field without an
  `autocomplete` of its own gets no suggestions from what the user typed before. Give each field its own
  token, or put the secret fields in a form of their own.
- **Card and code autofill.** A field's own token decides whether the browser offers a saved card or a
  code, and the form's `off` applies to fields without one. This follows from the HTML standard and the
  browsers' documentation and source ([sources](./DESIGN.md#secret-fields-and-the-browsers-session-files)).
  It was not tried with a saved card or with a code from a text message.
- **`sb-declarative-form`** sets the attribute on the form it renders once it has had a secret field. It
  then hands the browser its values only while it has a `name` and a form around it to submit them. That
  outer form needs `autocomplete="off"` too.

### A field you wrote yourself

An `<input>` or `<textarea>` you write inside `sb-input` or `sb-textarea` behaves as in plain HTML. After
Back, the browser fills in one with a card or code token:

| Your field                                        | Chromium  | Firefox   | WebKit                                  |
| ------------------------------------------------- | --------- | --------- | --------------------------------------- |
| `type="password"`                                 | empty     | empty     | empty                                   |
| with a card or code token                         | filled in | filled in | filled in                               |
| with such a token, in `<form autocomplete="off">` | empty     | empty     | `<input>` filled in, `<textarea>` empty |
| with `autocomplete="off"` on the field itself     | empty     | empty     | empty                                   |

WebKit fills in an `<input>` whatever the form says. Use the attribute form of the tag for a secret, or set
`autocomplete="off"` on your field, which also turns its autofill off.

A subclass of `FormAssociatedElement` chooses its own restorable state by overriding the protected
`restorableState(draft, formValue)` hook and reads it back in `restoreDraft(draft, state)`. The
default returns `formValue`, the `serializeFormValue(draft)` result the submission value was just
built from, so the draft is serialised once per edit. It leaves out a member that holds a `File`, a `Blob`
or a buffer, which JSON cannot write: after a restore the form keeps its own value there. Return `null` to
restore nothing. The browser may
still write the submission value to its session files. A form whose
draft should never be restored overrides `restoresFormState()` to return `false`: the browser is
given no state, `restorableState` is not called, and a state handed back is ignored.

The default `restoreDraft` asks the protected `restoresMember(name, value, draft)` hook about each
member of the saved state, because an older version of the page may have stored it. By default a
member is used when the draft has that key and either its current value is `null` or `undefined` or
both values have the same JSON type; any other member is ignored. Override the hook to accept an
optional member that starts absent, to accept `null` for a member that starts with a value, or to
validate what is inside an array or object. `__proto__` is never restored. A `DeclarativeFormElement`
accepts every declared field except a secret one, listed in `initialValues` or not, when the value
suits the field's kind. A conditional field, one you add to `fields` on `draft-change`, is not
declared yet when the state is restored: list it in `initialValues`, or its saved value is dropped.

## `checkbox-group`: items and value

`items` lists the choices. Each has a `label`, a `value`, and optionally `checked`, which is its default,
`disabled` and `testId`. `value` is the array of the checked values.

```ts
html`${checkboxGroup({
  label: 'Notify me by',
  name: 'channel',
  items: [
    { label: 'Email', value: 'email', checked: true },
    { label: 'Text message', value: 'sms' },
  ],
  onChange: (values) => save(values),
})}`;
```

- **The default** is `defaultValue`, or without it the items with `checked: true`. It shows until the user
  chooses or you write `value`, and `form.reset()` restores it. To drive the group, pass `value` on every
  render.
- **New items.** The choices stay when you set `items` again, and an item that was not there before shows
  its own `checked`. When the focused item is removed, focus moves to the nearest item left.
- **The form.** The element is one form control. It submits `name=value` for each checked, enabled item,
  like native checkboxes with the same name. `value` also holds a checked item that is disabled, which is
  not submitted.
- **`required`** needs at least one checked item. The legend shows ` *`, and the group's accessible name ends
  with the `required` message, since a group has no required state that a screen reader could read. A
  group that a `<label>` outside names has the word in its description.
- **"Select all"** checks or clears every enabled item and never submits. It fires `input` and `change`
  only when that changes something.

## `input` and `change`

Every value control fires the two events a native control does, from its tag, after the value, the form
value and the validity have changed. Read the value from `event.target`: `value`, or `checked` on a
checkbox and a switch, `files` on a file input, `pressed` on a toggle. This covers `sb-switch`,
`sb-checkbox`, `sb-checkbox-group`, `sb-file-input`, `sb-input`, `sb-number-input`, `sb-textarea`, `sb-otp-input`, `sb-slider` and
`sb-date-picker`, and in `@statebloom/view` `sb-combobox`, `sb-select`, `sb-radio-group`, `sb-toggle` and
`sb-toggle-group`.

```ts
form.addEventListener('change', (event) => autosave(event.target));
```

- `input` fires while the value changes, and `change` when it is committed: when a text field is left or
  takes Enter, and when a slider is let go. A control with one step, such as a checkbox or a select,
  fires both together.
- `input` is an `InputEvent`. Typing gives it the `data`, `inputType` and `isComposing` of the field.
- Writing a value from code, a form reset and a restore of the page fire nothing.
- Text that only filters a combobox or a command list, and a date that is not finished, fire nothing. A
  number field also fires `input` when its text stops or starts being a number.
- The field inside a tag does not fire `input` or `change` of its own past the tag. `beforeinput`,
  composition, keyboard and focus events pass as the browser sends them.
- A control you wrote inside the tag fires its own events, and the element adds none.
- The `onInput` and `onChange` of a template function receive the value and the event.

**Containers have events of their own.** An accordion, a split pane and a tab strip change what the page
shows, and no value of a form. They fire no `input` or `change`, so a listener on one hears a field
inside it only when it asks for the field's events, and a form around it does not take an opened section
for an edit.

| Element        | Event         | `detail`                                                                    |
| -------------- | ------------- | --------------------------------------------------------------------------- |
| `sb-accordion` | `open-change` | `values`: the open items                                                    |
| `sb-resizable` | `size-change` | `value`: the first pane's percentage; `dragging`: `true` while a drag lasts |
| `sb-tabs`      | `tab-change`  | `value`: the selected tab                                                   |

Save the size of a pane when `dragging` is `false`. The events bubble, so a listener on a container with
another one of its kind inside compares `event.target` with `event.currentTarget`.

## `checkbox`: Enter submits the form

Space toggles a focused `<sb-checkbox>`. Enter does not toggle it: it submits the associated form, as a
native checkbox does. It presses the form's first submit button, so validation runs, `event.submitter` is
that button, and nothing happens while the button is disabled or `loading`. This holds for the items
and the select-all box of a checkbox group too. Use Space, or `<sb-switch>` where Enter toggles, to
change the value from the keyboard.

`indeterminate` shows the mixed state. It is a property, as on a native checkbox, and changes neither
`checked` nor what the form submits. A click clears it and checks the box.

## `sb-declarative-form`: a form from a list of fields

```ts
html`${declarativeForm({
  fields: [
    { kind: 'input', label: 'Title', name: 'title', required: true },
    { kind: 'textarea', label: 'Note', name: 'note' },
  ],
  initialValues: { title: task.title, note: task.note },
  parse: (draft) => parseTask(draft),
  commit: (value) => save(value),
  onFormCancel: () => close(),
  submitLabel: 'Save',
})}`;
```

- **Required** are `fields`, `initialValues`, `parse`, `commit` and `submitLabel`. The form shows nothing
  until it has all of them. `submit-label`, `submitting-label`, `cancel-label`, `hide-cancel`,
  `hide-actions`, `form-id`, `disabled` and `readonly` are attributes too; the others are properties.
- **`parse` and `commit` are functions whose results the form uses**, so they are options and not events.
  `commit` receives what `parse` returned, and the form is busy until its promise settles. `commitError`
  receives what it threw and can return the messages to show.
- **`draft-change`** fires when the user edited a field, and when a reset or the browser replaced the values.
  Its `detail` is the draft. Writing options or `value` fires nothing. **`form-cancel`** fires when Cancel is
  pressed.
- **`initialValues`** can be written again. Equal ones change nothing. Different ones are a new record: a
  reset returns to them, and the fields the user has not edited take them.
- **`readonly`** locks the fields: no keyboard, pointer or touch input changes one, and their values are
  still submitted. Text and number fields are natively `readonly`. A checkbox and a select have no
  `readonly` in HTML, so they carry `aria-readonly="true"`, and a click or a choice is undone. The fields
  stay focusable. Code still writes them, and what you put in `body` is yours to lock. Submit and Cancel
  work as before, and `parse` still decides what is valid. As HTML does for a read-only control, a field
  is not validated on blur, the form's own checks of a required `select` and of a half-typed number are
  left out, and a surrounding `<form>` does not validate the element. The element is `:state(readonly)`.

## `DeclarativeFormElement`: buttons outside the form

`hideActions` leaves Submit and Cancel out, and `formId` sets the `id` of the `<form>` the element renders.
A button anywhere in the same tree then acts on the form through its `form` attribute: `type="submit"`
submits it, and Enter in a field does too, and `type="reset"` puts the initial values back. A dialog keeps
such buttons in view under a long form:

```ts
const actions = (loading = false): DialogAction[] => [
  { id: 'cancel', label: 'Cancel', onSelect: () => loading || handle.dispose() },
  { id: 'save', label: 'Save', type: 'submit', form: 'edit-task', loading, onSelect: () => {} },
];
const handle = openDialog({
  heading: 'Edit task',
  actions: actions(),
  body: declarativeForm({
    formId: 'edit-task',
    hideActions: true,
    onLoadingChange: ({ loading }) => handle.update({ actions: actions(loading) }),
    fields,
    initialValues,
    parse,
    commit,
    submitLabel: 'Save',
  }),
});
```

While `commit` runs the form is busy: `loading` is `true`, the element is `:state(loading)`, and
`loading-change` has fired with `{ loading: true }`; it fires again with `false` when the commit settles.
Give your buttons that state yourself. The form refuses a second submit and a reset meanwhile. Hold a button
of yours that closes something still yourself. `disabled` on the element disables its fields and leaves
buttons outside it enabled, though their submit is refused.

## `DeclarativeFormElement`: field names and ids

Every field `name` must be non-empty, well-formed (no lone surrogate) and unique within the form. Writing
`fields` that break this throws an `Error` naming the field, and the element keeps the previous ones. Written before
the element's tag is defined, they are passed to `reportError` instead and `fields` stays unset. Names with spaces, `%` or astral characters are accepted
and percent-encoded into one id token.

The element renders ids that embed a number unique to the instance, so two forms on one page never
share an id: the error slot of a field is `sb-declarative-form-<n>-<field>-error` (read it from
`fieldErrorId(field)`), and a select has the id
`sb-declarative-form-<n>-<field>-control`. A field name can never make a control id equal an error-slot
id. The text of the form-level summary has the id `form-validation-error-<n>` (`validationSummaryId`). Do not
hard-code these ids; query a control by `name` or `data-testid`.

## `DeclarativeFormElement`: required fields

`required: true` on a field of any `kind` adds the ` *` marker to its label and exposes the required
state to assistive tech: from the control, or for `checkboxes` from the group's name, which ends with
`requiredLabel` (default: the `required` message). It states the rule and does not enforce
it, so `parse` still has to reject the empty value. A required `select` that shows no choice because
none of its options holds its value is refused whatever `parse` says.

## `DeclarativeFormElement`: a select value without an option

A `select` shows no choice while none of its `options` holds the field's value: the initial value is
not listed, or a refresh removed the option the user had picked. `parse`, and so `commit`, then
receives `''` for the field, as the native control submits nothing. The draft keeps the value, so the
choice shows again when a later refresh brings the option back. To offer an explicit empty choice,
list an option with the value `''`.

`checkboxes` do the same for each value: a ticked one that is not among the `options` is left out of what
`parse` and `commit` receive, and is ticked again once its option is back.

## `DeclarativeFormElement`: hints

`hint` on a field of any `kind` shows help text with the field, such as a format rule, and adds it to
the control's `aria-describedby` (to every option's for `checkboxes`). It stays while the field's
error is showing, and a screen reader hears the error first.

```ts
{ kind: 'input', label: 'Date', name: 'date', hint: 'Use the format YYYY-MM-DD.' }
```

## `DeclarativeFormElement`: errors, submitting and focus

A field is validated on submit. An `input` field with `type: 'email'`, or with
`liveValidate: true`, is also validated when it loses focus, and from then on at every edit, so its
error clears as soon as the value is fixed. Editing a field clears that field's error and any
form-level message; the other fields keep their errors until they are edited or the form is
submitted again. That holds for an error from `commitError` on such a live field too: only an edit of
its own field or another submit takes it away. A field that a later `fields` leaves out takes its error
along. The element is invalid for a form around it exactly while an error shows.

The person filling in the form reads the `message` of each issue `parse` returns: under its field
(`path[0]`), or above the fields for an empty `path`. Write each one as a sentence that names the
field and says what is wrong and how to fix it, since a single field error is also the text above
the fields. A schema library's own messages are usually written for developers, so set your own. An empty `message`
shows "{label} is not valid.". The `invalid(label, issue)` message of the `form` group translates or
replaces the text ([message catalog](#text-the-elements-bring-themselves)).

A `number` field is an [`sb-number-input`](#number-input-reading-and-writing-a-number). It shows the draft in
the writing of the user's locale, and the draft has the number as plain text: a typed `1.234,50` in German is
`'1234.5'`. `formatOptions` on the field sets the format, such as `{ useGrouping: false }` for a year. Text
that is not a number, such as `1e`, is `''` in the draft. The field says so when the user leaves it, and
submitting it marks the field invalid, whatever `parse` says about `''`. The draft does not keep zeros in
front, so use `kind: 'input'` with `inputmode: 'numeric'` for a security code or a postal code.

When a mouse press on Submit or Cancel takes focus from such a field, its error and the summary above
the fields appear only when the press ends. The buttons therefore stay where they
are until the release, and the first click submits or cancels. Leaving the field with the keyboard
shows the error at once.

A field whose `autocomplete` token marks a password, one-time code or payment card is submitted and
[never restored](#passwords-one-time-codes-and-card-numbers-are-empty-after-back). The element remembers the name for as long as it lives, so this holds
after a later `fields` leaves the field out or changes its token. If a stored state had filled a field
before a later `fields` marked it, the field goes back to its `initialValues` entry unless the user or
your code has changed it since.

While `commit` runs, the fields, Cancel and Submit carry `aria-disabled="true"` and take no input
(text fields are `readonly`, a checkbox or select change is undone, Cancel and a second submit do
nothing). They are not natively disabled, so the control that had focus keeps it; style the in-flight
state with the host's `:state(loading)`, and read it in code from `loading` or `loading-change`. `disabled` and a disabled `<fieldset>`
still disable the controls natively.

When a submit fails, focus moves to the first invalid field, or to the summary above the fields when
no field is invalid (a failed save with no field issue from `commitError`).

## Attributes, properties and events

The button and every form control can be written in HTML. Define them once. `sb-button`, `sb-input`,
`sb-textarea`, `sb-checkbox`, `sb-switch`, a one-thumb `sb-slider` and `sb-file-input` take your own
control or attributes. The other controls take attributes and properties only. Only your own control
works before scripts load: the attribute form shows nothing until its element is defined.

```html
<!-- You write the native control. The element gives it its look and what is missing around it. -->
<sb-button tone="info"><button type="submit">Save</button></sb-button>
<sb-switch
  ><label>Alerts <input type="checkbox" name="alerts" checked /></label
></sb-switch>

<!-- You write attributes. The element renders the control. -->
<sb-button tone="info" type="submit" label="Save"></sb-button>
<sb-switch label="Alerts" name="alerts" checked></sb-switch>
```

**With your own control**, that control keeps its value, its events, its validation and its place in
the form, and it works before the script loads. Options that belong to it (`name`, `value`, `type`,
`disabled`, `required`, `checked`) go on the control. The element adds classes, ids in
`aria-describedby` and the ARIA state it needs, puts them back when a framework rewrites an attribute,
and never moves or changes your nodes. An `<sb-button>` also takes an `<a href>`, and an icon beside or
in place of the text.

**With attributes**, every option is an attribute and a property: `hide-label` and `hideLabel`. An
invalid value gives the default, and development builds say so. `<sb-button>` needs a `label`. Loose
text (`<sb-button>Save</sb-button>`) stays plain text, and development builds show both correct forms.

```ts
const alerts = document.querySelector('sb-switch');
alerts.checked = true; // shown, submitted and valid at once; fires nothing
alerts.addEventListener('change', () => save(alerts.checked));
```

- **Values.** `checked` is the state now. `defaultChecked`, which the `checked` attribute sets, is what
  shows until something changes it and what a form reset restores. To give a switch its starting state
  from a framework, bind `defaultChecked`; to drive it, bind `checked`.
- **Events.** A switch fires `input` and then `change` from its tag, after `checked`, the form value and
  the validity have changed. A button's native `click` bubbles from the button inside; it does not fire
  while the button is disabled or `loading`. Elements have no `on…` properties.
- **Rendering.** An option reads back at once. Several writes in one task cause one render, in a
  microtask; await `updateComplete` before you measure or read the DOM. `focus()` renders first.
- **Names.** `label` is visible and names the control; `hide-label` hides it from sight. `labelledby` and
  `describedby` take ids. A `<label for>` outside a switch names it and toggles it.
- **The tag.** `class` styles the tag, `root-class` the control inside it, and `test-id` sets the
  `data-testid` of the control the element renders. `<sb-button>` is `display: contents`, so give a margin
  to `root-class`. `hidden` hides the component.

In a lit template, `button()` returns a bare `<button>` and `switchControl()` an `<sb-switch>`:

```ts
html`${button({ tone: 'info', onClick: save }, 'Save')}
${switchControl({ label: 'Alerts', checked: alerts(), onChange: (on) => alerts.set(on) })}`;
```

**Server-rendered React.** Write `defer-hydration` on the tag until the component has hydrated. The
element does nothing while the attribute is there, and a control you wrote works as plain HTML. Without
it, an element that upgrades first adds nodes React does not expect, and React replaces them together
with what the user has typed.

```tsx
export function EmailField() {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  return (
    <sb-input defer-hydration={!hydrated}>
      <label>
        Email <input name="email" type="email" />
      </label>
    </sb-input>
  );
}
```

## Elements for the template functions

`card`, `spinner` and the other template functions each have an element that renders them.
(`<sb-button>` is described above.) It needs no lit in your code: define it once, then write its
options as attributes, or as properties where they hold a list, a function or a DOM node.

```ts
import { definePagination } from '@statebloom/ui/pagination';

definePagination(); // registers <sb-pagination>
```

```html
<sb-pagination page="1" page-count="8"></sb-pagination>
```

```ts
const pages = document.querySelector('sb-pagination')!;
pages.addEventListener('page-change', (event) => {
  show(event.detail.page);
});
```

In React 19: `<sb-pagination page={page} page-count={8} onpage-change={show} />`. The element goes to
the page the user chose, sets its `page` and then fires `page-change`. A `page` you write always
applies, so write the previous one to stay there. The element updates its nodes in place, so focus
stays where it was. A property assigned before the tag is defined is applied when it is.

The page the user chose is announced politely, as "Page 3 of 8", in the words of `compactPageLabel`,
since focus stays on the button. A page you set from code is not. Set `silent` when your application
announces the change itself.

For pages that work without scripts and open in a new tab, write a list of links inside the tag. The element
styles them where they are. The browser or your router follows them, so the attributes of the tag have no effect
and `page-change` does not fire:

```html
<sb-pagination>
  <nav aria-label="Results pages">
    <ul>
      <li><a href="/results?page=1" aria-current="page">1</a></li>
      <li><a href="/results?page=2">2</a></li>
      <li><a rel="next" href="/results?page=2">Next</a></li>
    </ul>
  </nav>
</sb-pagination>
```

| Element              | Attributes                                                                                                      | Properties only                                                                                      | Events                                                             |
| -------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `sb-app-shell`       |                                                                                                                 |                                                                                                      |                                                                    |
| `sb-avatar`          | `alt`, `src`, `initials`, `size`                                                                                |                                                                                                      |                                                                    |
| `sb-badge`           | `tone`, `label`                                                                                                 |                                                                                                      |                                                                    |
| `sb-breadcrumb`      | `label`                                                                                                         | **`items`**                                                                                          | `item-activate`, detail `{ item, index }`; cancel to stop the link |
| `sb-card`            | `size`, `tone`                                                                                                  |                                                                                                      |                                                                    |
| `sb-callout`         | `tone`, **`heading`**, `description`, `heading-level`, `announce`, `dismissible`                                | `action`, `returnFocus`; rich `heading` and `description`                                            | `dismiss`; cancel to keep it open                                  |
| `sb-conflict-notice` |                                                                                                                 | **`conflicts`**, **`store`**, **`keepMine`**, `describe`, `fieldLabel`, `formatValue`, `returnFocus` |                                                                    |
| `sb-data-list`       |                                                                                                                 | **`items`**                                                                                          |                                                                    |
| `sb-empty-state`     | **`heading`**, `description`, `heading-level`, `size`, `announce`                                               | `icon`, `action`; rich `heading` and `description`                                                   |                                                                    |
| `sb-error-state`     | **`message`**, `layout`, `action-label`, `action-pending`, `secondary-action-label`, `secondary-action-pending` | `testIds`; rich `message`                                                                            | `action-activate`, detail `{ action: 'primary' \| 'secondary' }`   |
| `sb-item`            | **`heading`**, `description`                                                                                    | `media`, `actions`; rich `heading` and `description`                                                 |                                                                    |
| `sb-pagination`      | **`page`**, **`page-count`**, `sibling-count`, `label`, `silent`                                                | `pageLabel`, `compactPageLabel`                                                                      | `page-change`, detail `{ page }`                                   |
| `sb-progress`        | `label`, `value`, `max`, `indeterminate`, `size`, `tone`                                                        |                                                                                                      |                                                                    |
| `sb-reject-notice`   |                                                                                                                 | **`rejects`**, **`store`**, **`reapply`**, `describe`, `returnFocus`                                 |                                                                    |
| `sb-side-nav`        |                                                                                                                 |                                                                                                      |                                                                    |
| `sb-skeleton`        | `shape`                                                                                                         |                                                                                                      |                                                                    |
| `sb-sparkline`       | `label`, **`color`**                                                                                            | **`data`**                                                                                           |                                                                    |
| `sb-spinner`         | `label`, `size`                                                                                                 |                                                                                                      |                                                                    |
| `sb-sync-status`     | `offline`, `pending`, `retrying`, `unanswered`                                                                  |                                                                                                      |                                                                    |
| `sb-tabs`            | `label`, `labelledby`, `value`, `orientation`, `tab-class`                                                      | **`tabs`**                                                                                           | `tab-change`                                                       |

A bold option is required: the element renders nothing until it has it. Each element also takes
`test-id`, and `messages` where it has built-in text. A rich property takes a string, a DOM element
you built, or a lit template. An element you pass stays yours to update; in React, `createPortal`
into it. Pass one instance in one place only, since a node has one parent. `sb-reject-notice` and
`sb-conflict-notice` have no events: `reapply`, `keepMine` and the `store` calls do the work and are
awaited, so they are always functions.

In a lit template the functions take the same options, `root-class` spelled `class`, with a callback
for each event: `pagination({ page, pageCount: 8, onPageChange: ({ page }) => show(page) })`.
`avatar()` and `tabs()` return their tag, and `tabs()` takes `onTabChange`.

**The tag itself.**

- `<sb-card>` and `<sb-badge>` style their own tag, and what is inside it is yours: add, change and
  remove children on every render. `class` on the tag is yours too.
- A child of `<sb-card>` or of the card of `card()` with `data-card-media`, `data-card-header`,
  `data-card-body` or `data-card-footer` is a region. The media reaches the edges, the footer has a line
  above it, and the card has no padding of its own, so put its text in a region too. `card()` writes
  them for its `media`, `header` and `footer` options and takes the children as the body.
- The other elements render their own content, so put nothing between their tags. They are
  `display: contents`: the component is laid out as if the tag were not there, so a margin on the tag
  does nothing. Style the component through `root-class`.
- `hidden` on the tag hides the component.
- The role and the name are on the component's own node, inside the tag for a rendering element, so an
  `aria-label` on the tag names nothing.
- `<sb-spinner>`, `<sb-sync-status>`, `<sb-reject-notice>`, `<sb-conflict-notice>`, and an `<sb-empty-state>` or `<sb-callout>` with
  `announce`, speak as their template functions do. Moving one in the page does not repeat what it said.
  Taking `hidden` off a spinner, an empty state or a callout does, since it appears again.

## Headings in `emptyState` and `item`

`emptyState` renders its `heading` at the `headingLevel` you pass (`2` to `6`). The level is required,
because only the caller knows the outline around it: under a page's `<h1>` it is `2`. On
`<sb-empty-state>` the `heading-level` attribute defaults to `3`, so that markup without it still shows
its message; set it wherever `3` would skip a level. `item` renders no heading of its own. Its `heading`
and `description` take text, a template or a DOM element, as `emptyState`'s do: text renders as a
plain title line or a muted paragraph, and a template or element carries your own heading at whatever
level the outline needs.

## Announcements from `spinner` and `emptyState`

`spinner` speaks its `label` once, politely, when it appears and when the label changes. Several
spinners with the same label that appear together are spoken once. A spinner inside
`aria-hidden="true"`, `hidden` or `inert` is not announced, so wrap one in `aria-hidden="true"` when
other text already says what is loading. A spinner that stays in the page while a render hides it, and a
later one shows it again, is spoken each time it is shown.

`emptyState` is silent unless you pass `announce: true`. Pass it when the empty state answers
something the user did, such as a filter that matches nothing: its heading and description are then
spoken once, politely, when it appears and when a render changes them. Leave it out for a list that is
empty when the page opens.

Both speak through the shared live regions of `announce()` from `@statebloom/view`, since a live region
that enters the page together with its text is often not read. An application whose first announcement
comes right after it starts calls `mountAnnouncer()` from `@statebloom/view/announcer` at startup.

## `app-shell` and `side-nav`: the frame of an application

`<sb-app-shell>` lays out landmarks you write, as its direct children: a `<header>`, a `<nav>` with a name, and
your `<main>` right after the `<nav>`. Any other child takes a full row.

```html
<sb-app-shell>
  <header>Acme</header>
  <nav aria-label="Main">
    <sb-side-nav>
      <ul>
        <li><a href="/" aria-current="page">Home</a></li>
        <li>
          <details>
            <summary>Reports</summary>
            <ul>
              <li><a href="/reports/sales">Sales</a></li>
            </ul>
          </details>
        </li>
      </ul>
    </sb-side-nav>
  </nav>
  <main id="main" tabindex="-1">…</main>
</sb-app-shell>
```

- The `<nav>` is a column of 15rem while the shell is at least 48rem wide. Below that, a button in the header
  opens the same `<nav>` as a panel at the inline start. No child is moved or replaced.
- The panel is not modal. It closes on Escape, on a press outside, on a followed link and when focus goes
  elsewhere. Focus in the `<nav>` goes to the button when the `<nav>` is hidden.
- `<sb-side-nav>` styles your list. It marks the link that has `aria-current="page"` with `data-current` and
  opens the groups around it. Your application sets `aria-current`, in each page or after each navigation of
  its router.
- The shell sets `popover` on the `<nav>`, and an `id` if it has none. Do not use `popover` there yourself.
  The menu button scrolls with the page, so a `<header>` with `position: sticky` would lose it.
- In a lit template, `appShell({}, …children)` and `sideNav({}, …children)` return the tags.

## `callout`: a message that stays in the page

`<sb-callout>` and `callout()` show a title, an optional `description`, one or two buttons in `action` and,
with `dismissible`, a close button. `tone` is `neutral`, `info`, `success`, `warning` or `danger`. Each
has its own icon and a hidden word from the message catalog, so the tones do not differ by color alone. The
title is plain text unless `headingLevel` makes it a heading.

```ts
callout({ tone: 'warning', heading: 'Your trial ends in 3 days' });
callout({ tone: 'success', heading: 'Invitation sent', announce: true, dismissible: true });
```

There is no `alert()`, since a factory of that name passes the type check without its import and opens the
browser's own alert. The callout is no live region and is silent unless you set `announce`. With it, the
text is spoken once, politely, when the callout appears and when a render changes it. Set it on a message
that answers something the user did. For a load that failed and offers Retry, use
`errorState({ layout: 'banner' })`, which is always an alert.

The close button fires a cancelable `dismiss` and then sets `hidden` on the tag, so the callout stays closed
across renders. Set `hidden = false` to show it again, and with `announce` it is spoken again. If the focus was inside, or nowhere, it moves to what
`returnFocus()` returns, else to the next Tab stop after the callout, else to the one before, else to
`<main>`. Focus that is elsewhere does not move. `callout()` returns the `<sb-callout>` tag.

## `rejectNotice`, `conflictNotice` and `syncStatus`: telling the user where their changes are

All three take plain data and callbacks, so they work with `@statebloom/store` without importing
it: its write-path coordinator, the store handle of `createSyncedStore` and a `createLocalStore`
fit the `store` option as they are. Render them on every render, also when there is nothing to show:
each renders an empty element then, which holds what the previous render listed (so only a change
is announced) and keeps the page from moving when it fills.

`rejectNotice({ rejects, store, reapply, describe?, messages?, returnFocus? })` lists every write
that did not go through, in the order given, each with a Retry and a Discard button:

- A refused write (`reason` `'refused'`, or no `reason`, as in a local store's `log.rejects`):
  Retry calls `reapply(reject)`, which writes `reject.change` again with `reject.op`, waits for a promise it returns,
  then calls `store.acknowledgeReject(intentId)` and `store.flush()` when the store has one. When
  `reapply` throws or its promise rejects, the reject stays listed. Discard calls
  `acknowledgeReject`.
- An unanswered write (`reason` `'unanswered'`, from `listRejects()`): Retry calls
  `store.retryUnanswered(intentId)`, then `flush()`; Discard calls `store.discardUnanswered`.
  `acknowledgeReject` would leave such a write in place, so it is not called. Listing an unanswered
  write with a store that lacks either method throws.

The text of each write is `describe(reject)`, in the user's terms ("Marking 'Write the docs' as done
was not saved."), or else a generic sentence per reason. The `auditLabel` of an intent is a
developer's name and is never shown. Every string, the button labels and the announcement included,
can be replaced through `messages`, or translated for the whole application in the `rejectNotice` group
of the [message catalog](#text-the-elements-bring-themselves).

New rejects are announced with `announce()` from `@statebloom/view`, politely and once each; the
list itself is not a live region, so nothing is spoken twice. When the user resolves a notice and
its item leaves the list, focus moves to the next notice (the previous one if it was the last),
then to `returnFocus()` once the list is empty, else to the notice's own container, so the next Tab
continues from where the notice was. Pass the control the change came from as `returnFocus`.
Focus the user moved elsewhere while the action ran stays where it is.

`conflictNotice({ conflicts, store, keepMine, describe?, fieldLabel?, formatValue?, messages?,
returnFocus? })` lists every write that lost against a newer version on the server. Each shows the fields
that differ, with the user's value and the server's, and two buttons:

- **Keep mine** calls `keepMine(conflict)`, which writes the change again with the conflict's `op` and the
  server's revision as `expectedRevision`. For the synced store the write also names the conflict, with its
  `intentId` as `conflictIntentId`. The notice waits for a promise that returns, then clears the conflict and calls
  `store.flush()` when the store has one. When `keepMine` throws or its promise rejects, the conflict
  stays listed. When the new write loses too, it is listed as a conflict of its own.
- **Use theirs** writes nothing. A local store takes the server's row (`adoptConflict`); the synced store
  clears the conflict (`clearConflict`) and gets the row from its feed.

`conflicts` takes what `describeConflict()` of `@statebloom/store` returns for a conflict: `intentId`, and
`fields` with the values that differ. Data of your own fits with those two. `describe(conflict)` says
what the conflict is about and `fieldLabel(field, conflict)` names a field. Text, numbers and booleans are
shown as they are. For a date, a list or an id that stands for something, give
`formatValue(value, field, conflict)`, which returns text or a template. A conflict with `op: 'delete'`
has no fields, and without a `describe` it says that the user deleted what the server changed
(`messages.deleteConflict`). Announcements and focus are those of `rejectNotice`.

`syncStatus({ offline?, pending?, retrying?, unanswered?, messages? })` is one line of text:
empty when everything is saved, otherwise "Saving 2 changes.", "The server did not answer. Trying
again.", "2 changes could not be sent." or "Offline. 3 changes will be sent when you are back online.".
When several apply, the later one in that list is shown; `syncStatusPhase()` returns which. The line
keeps its height when empty. Going offline, a retry and writes that were not sent are announced
politely, as is the recovery from them; the routine saving and saved of each write is not.
`syncStatusState({ online, intents, retrying?, rejects? })` derives the numbers from an intent log:
`coordinator.snapshot().intents` with `listRetrying()` and `listRejects()`, or a local store's
`log.intents`. In place of `intents` it takes `pending`, the count of writes not confirmed yet, so a
sync state (`{ conflicts, pending, rejects, retrying }`, from the coordinator's `syncState()` or the synced
store's `subscribeSyncState`) fits as `syncStatusState({ online, ...state })`, which returns
`offline`.
`@statebloom/store` does not detect connectivity; `online` is the application's, for example
`navigator.onLine` kept current by the `online` and `offline` events.

```ts
render(
  html`${syncStatus(
    syncStatusState({
      online: navigator.onLine,
      intents: coordinator.snapshot().intents,
      retrying: coordinator.listRetrying(),
      rejects: coordinator.listRejects(),
    })
  )}
  ${rejectNotice({
    rejects: coordinator.listRejects(),
    store: coordinator,
    reapply: (r) => coordinator.emit(editOf(r.entityId, r.op, r.change)),
    describe: (r) => t('task.notSaved', { task: titleOf(r.entityId) }),
    returnFocus: () => taskList,
  })}`,
  host
);
```

With the synced store (`createSyncedStore`), the page has the store handle and no coordinator. The handle
delivers the sync state through `subscribeSyncState(listener)`, once the store core answers and
after each change, so all three render from the handle alone; the handle is also the `store` of
`rejectNotice` and `conflictNotice`:

```ts
const stop = store.subscribeSyncState<Task>((state) =>
  render(
    html`${syncStatus(syncStatusState({ online: navigator.onLine, ...state }))}
    ${rejectNotice({
      rejects: state.rejects,
      store,
      reapply: (r) => store.emit(editOf(r.entityId, r.op, r.change)),
      describe: (r) => t('task.notSaved', { task: titleOf(r.entityId) }),
      returnFocus: () => taskList,
    })}
    ${conflictNotice({
      conflicts: state.conflicts.map(describeConflict),
      store,
      keepMine: (c) =>
        store.emit({
          ...editOf(c.entityId, c.op, c.change, c.serverRevision),
          conflictIntentId: c.intentId,
        }),
      describe: (c) =>
        t(c.op === 'delete' ? 'task.deleteConflict' : 'task.conflict', {
          task: titleOf(c.entityId),
        }),
      fieldLabel: (field) => t(`task.${field}`),
      returnFocus: () => taskList,
    })}`,
    host
  )
);
```

Call `stop()` when the view goes away. The store core answers the subscription with
`createSyncStateFeed` from `@statebloom/store/internal`; the `@statebloom/store` README,
"Showing it to the user", has the wiring.

`examples/react-kernel-demo` uses `rejectNotice` and `syncStatus` over a `createLocalStore`, and
`examples/reference-consumer` uses `conflictNotice` over the synced store.

## `accordion` and `resizable`: the markup the class functions expect

Both modules style elements of `@statebloom/view/primitives` (`defineAccordion()`, `defineResizable()`); you
register those and write their markup, then put one class function on each part.

- `accordion`: put `accordionClass()` on `<sb-accordion>`, `accordionItemClass()` on each
  `<sb-accordion-item>`, `accordionTriggerClass()` on each `<sb-accordion-trigger>` and
  `accordionPanelClass()` on each `<sb-accordion-panel>`. Wrap each trigger in a heading of the level
  your outline needs and give it `accordionHeadingClass()`, which removes the browser's heading margin
  and size. The open/closed chevron is the trigger's own `::after`; you add no icon.
- `resizable`: put `resizableClass()` on `<sb-resizable>`, `resizablePaneClass()` on both
  `[data-resizable-pane]` elements and `resizableHandleClass()` on `[data-resizable-handle]`. To style
  the step buttons, write them yourself as `<button type="button">` elements with
  `data-resizable-step="decrease"` or `"increase"`, an `aria-label` and `resizableStepClass()`,
  inside a `[data-resizable-gutter]` wrapper with `resizableGutterClass()`. The buttons the element
  generates when you write none take no class. The element writes `data-orientation` on the handle and
  `data-disabled` on a step button at `min` or `max`, which the classes style. With
  `orientation="horizontal"` the panes are stacked and size from the host's height, which
  `resizableClass()` sets to `h-64`; pass another height through `class`.

## `select`: the markup the class functions expect

`select` styles the compound Select of `@statebloom/view/overlays` (`defineSelect()`); you register
it and write its markup. Put `selectClass()` on `<sb-select>`, `selectTriggerClass()` on
`<sb-select-trigger>`, `selectContentClass()` on `<sb-select-content>` and `selectItemClass()` on
each `<sb-select-item>`. The text you write in the trigger is the placeholder, and it stays as you wrote
it: the trigger shows the selected label in its place, and an icon beside it stays. So `textContent` of
the trigger is the placeholder also after a choice; read `value` of the `<sb-select>`. The trigger is a `combobox` and the content a `listbox`, and neither takes
its name from its text, so give both an `aria-labelledby` that points at your visible label. The
chevron on the trigger and the check mark on a selected item are drawn by the parts' own
pseudo-elements; you add no icon. A disabled select is styled from the `disabled` attribute on
`<sb-select>` or on an enclosing `<fieldset>`.

## `menu`: the markup the class functions expect

`menu` styles the three menu elements of `@statebloom/view/overlays`: `<sb-menu>` (`defineMenu()`),
`<sb-context-menu>` (`defineContextMenu()`) and `<sb-menubar>` (`defineMenubar()`). You register
them and write their markup; the popup, item, separator and label functions are the same for all
three.

- The part that opens the menu: `menuTriggerClass()` on the `[data-menu-trigger]` button of
  `<sb-menu>` (an outline button with a chevron; pass `class: 'after:hidden'` to drop the chevron),
  `contextMenuTriggerClass()` on the `[data-context-menu-trigger]` area of `<sb-context-menu>`, and
  `menubarClass()` on `<sb-menubar>` with `menubarTriggerClass()` on each `[data-menubar-item]`.
- `menuContentClass()` on every popup (`[data-menu-content]`, `[data-context-menu-content]`) and
  `menuItemClass()` on every item. Write items as `<button type="button">`, or as `<a href>` where one goes to a
  page. The popup of a menubar
  item, and a submenu in any of the three, is the element right after the item that opens it:
  `<button type="button" data-menu-item>Share</button><div data-menu-content>…</div>`
  (`data-context-menu-item` and `data-context-menu-content` in a context menu). An item that owns a
  submenu gets its chevron from `data-submenu`, which the element writes.
- To style an open trigger, menubar item or submenu owner yourself, select `data-state="open"`; the
  elements write `"open"` or `"closed"` on each. On a `[data-context-menu-trigger]` the hook is
  `data-context-menu-state`.
- `<sb-menu>` names its popup after the trigger, and `<sb-menubar>` after the item that owns it. The
  trigger of `<sb-context-menu>` is an area whose text can be long, so its popup takes only the
  area's `aria-label` or `aria-labelledby`; without one, put an `aria-label` on
  `[data-context-menu-content]`.
- Give a `<sb-context-menu>` area that holds links or buttons, or that is a row or a list item, a
  visible menu button that calls `show()` on the element: such an area keeps its own role, and nothing
  else announces its menu. See "Context menu triggers" in the `@statebloom/view` README.
- For a menu that opens before your scripts load and without them, add the browser's own `popover` and
  `popovertarget`: see "Popovers and menus without scripts" in the `@statebloom/view` README. Until the
  element places it, a popup with these classes is in the top left corner of the window.
- Mark a disabled item with `aria-disabled="true"` and omit `disabled`: the elements read the ARIA attribute to refuse
  activation, and `menuItemClass()` styles it.
- Between items, a `<div role="separator">` with `menuSeparatorClass()`. You can wrap items in a
  `<div role="group" aria-labelledby="…">` whose first child is the label, with `menuLabelClass()`.

For a checkbox or radio item, set `role="menuitemcheckbox"` or `role="menuitemradio"` on the item and
keep its `aria-checked` current in your click handler. The elements keep that role (every other item
becomes `menuitem`), and activating such an item runs your handler without closing the menu, so a
"Show grid" toggle or a "Sort by" set can be changed more than once. `menuItemClass()` styles them like
any other item; it draws no check mark, so add one from `aria-checked`. In all three menus, typing a
character moves to the next item whose label starts with it; typing it again cycles through the
matches.

## `openDialog`, `openAlertDialog` and `openDrawer`: the panel

The `actions` are a footer under the content. It stays in view while the content scrolls, and it
scrolls with the content where the panel is too low for both, for example at 400% zoom.

`rootClass` puts your classes on the panel, the `<dialog>`, and `class` puts them on the body. One rule
changes its padding, border and radius:

```ts
openDialog({ heading: 'Rename', rootClass: 'compact-panel', onClose: () => handle.dispose() });
```

```css
.compact-panel {
  padding: 1rem;
  border-width: 2px;
  border-radius: 4px;
}
```

In a `swipeable` drawer the panel is the element `[data-dialog-surface]` in the `<dialog>`, and gets those classes.

The tokens do it for every dialog and drawer: `--sb-dialog-padding`, `--sb-border` and
`--sb-radius-lg`.

An `update()` with other `actions` knows an action again by its `id`, else by its `label`. The button of that
action stays, with the focus if it has it. So give an `id` to an action whose label changes, such as "Save" and
"Saving…", or whose label is a template you build for each update. After `dispose()` an `update()` does nothing.

`dialogBody()` and `dialogFooter()` give the two parts for the `body` and `footer` of an `<sb-dialog>`
you open yourself.

## `openDialog`, `openAlertDialog` and `openDrawer`: how they come and go

A dialog grows a little from its centre as it fades in (200ms) and leaves the same way (120ms). A drawer slides
in from its edge and back. With `prefers-reduced-motion: reduce` neither moves, and both fade.

A dialog has closed before it fades out: `dispose()` restores focus before it returns, and the page takes input
at once. Its element stays in the document, `inert`, until the fade ends. A test that looks for the element
right after `dispose()` waits for it to go, or looks for `dialog[open]`. A test that measures a dialog or its
contrast first waits for the animations of the `<dialog>`. `dispose()` of a drawer removes the element at
once.

`openDrawer({ swipeable: true })` lets a finger swipe the drawer back out through its edge, on a touch screen. It
follows the finger and closes once it has left the screen; let go before half of the way, it comes back. Where the
content scrolls, a `block-end` drawer moves when it is pulled on from the top of the content. With
`prefers-reduced-motion: reduce` the drawer stays where it is and fades out after the swipe. The close button, Escape
and a tap outside work as before, so nobody has to swipe. A `persistent` drawer cannot be swiped. Use that for a form
whose input would be lost, since a swipe asks nothing before it closes.

## `openDialog`, `openAlertDialog` and `openDrawer`: where focus goes

When one of these opens, focus goes to the first of these that can take it:

1. `initialFocus`: an element in `body`, or the `id` of an element in the dialog. Give a footer
   action an `id` and name it here to start an alert dialog on its safe action when the deleting
   one comes first:
   ```ts
   const handle = openAlertDialog({
     heading: 'Discard changes?',
     description: 'Your unsaved edits will be lost.',
     actions: [
       { label: 'Discard', tone: 'danger', onSelect: discard },
       { id: 'keep-editing', label: 'Keep editing', variant: 'primary', onSelect: keep },
     ],
     initialFocus: 'keep-editing',
     onClose: () => handle.dispose(),
   });
   ```
2. An element in `body` with the `autofocus` attribute.
3. The first element in the body that Tab reaches, if it is in view without scrolling.
4. Where Tab reaches nothing in the body and the whole body is in view, the first footer action.
5. The close button.

So a dialog whose text is longer than the panel opens at the start of the text, with the focus on the
close button. The actions stay in view under such a text, and they do not take the focus: nobody
accepts by pressing Enter at once a text they have not read. `initialFocus` and `autofocus` win
also when their element is further down, and the dialog scrolls to it. The close button is always
rendered. Where a stylesheet of the page hides it, the content takes the focus instead, at its top.

A text field that already holds a value gets the focus two frames after the dialog opened, so that
VoiceOver reads the dialog first; other targets get it at once. In Safari the caret is then at the
start of the value. To choose the caret or a selection, set it before you open the dialog. The field of
a command palette (`sb-command`), or any field whose `aria-controls` names a list that shows a selected row,
also gets the focus two frames later, so that NVDA reads the dialog first.

When it closes, or `dispose()` closes it, focus returns to the element that had it before the
dialog opened. If that element has left the document (a "Delete" confirmation opened from the row it
deletes) or cannot take focus, focus goes to the element `fallbackFocus()` returns. It is called at
that moment, so it can return an element created by the change. Without it, or when it returns
nothing focusable, focus goes to the page's `<main>` landmark, which gets `tabindex="-1"` until it
loses focus. A page with no `<main>` leaves focus on `<body>`.

## `popover` and `tooltip`: the markup the class functions expect

Both modules style elements of `@statebloom/view/overlays` that render nothing: `<sb-popover>`
(`definePopover()`) and `<sb-tooltip>` (`defineTooltip()`). You register them and write their
markup.

- `popover`: put `popoverTriggerClass()` on the `[data-popover-trigger]` button and
  `popoverContentClass()` on the `[data-popover-content]` panel. A panel without a `role` becomes a
  `dialog` named by its trigger; give it an `aria-labelledby` that points at its title when it has
  one. Your own `role` is kept, and the trigger's `aria-haspopup` follows it. The element closes the
  panel on Escape, on a press outside it, when focus moves from the trigger or the panel to anything
  outside both (Tab past the panel's last control), and on a second click of the trigger, and has no
  close method: a close button inside the panel
  clicks the trigger, then focuses it. `placement="bottom-start"`, `"bottom"` (the default) or `"bottom-end"`
  puts the panel below the trigger. The trigger has `data-state="open"` or `"closed"`, which
  `popoverTriggerClass()` styles.
- `tooltip`: put `tooltipContentClass()` on the `[data-tooltip-content]` bubble. The trigger keeps
  its own look (a `button()` or `buttonClass()` button) and, when it shows only an icon, its own
  `aria-label`: the element points the trigger's `aria-describedby` at the bubble, so the bubble
  describes the trigger and does not name it. `placement` (`top` by default) picks the side.
- For a panel that opens before your scripts load and without them, add the browser's own `popover` and
  `popovertarget`: see "Popovers and menus without scripts" in the `@statebloom/view` README. Until the
  element places it, a panel with these classes is in the top left corner of the window.
- Neither class sets a `display`: the elements hide the panel and the bubble with `hidden` and the
  Popover API, which a `display` utility would override.

The toaster (`<sb-toaster>` and `toast`) renders and classes every part of a toast itself, so there
is no module for it. Its timing (the `duration` attribute), announcements and keyboard behavior (F6 moves
focus to the newest toast and back) are described under "Toasts" in the `@statebloom/view` README.

The toast stack is fixed to the top of the window and moves to the bottom when it would hide the control
that has keyboard focus (WCAG 2.4.11, Focus Not Obscured), so your page needs no scroll padding for it.

## Typed tags

Every element in this package declares its default `sb-*` tag on `HTMLElementTagNameMap`, so
`document.createElement('sb-input')` returns `InputElement` without a cast and template tools know
the tag. An element registered under another tag or prefix needs your own declaration.

JSX has its own list of tags. Import the one for your framework, for its types only, and `<sb-input>`
type-checks with its attributes, properties and events:

```ts
import type {} from '@statebloom/ui/jsx/react'; // or jsx/preact, jsx/solid
```

The elements of `@statebloom/view` have the same three entries under `@statebloom/view`. They are
declarations only, so they add nothing to a bundle, and `react`, `preact` and `solid-js` stay
optional peers. A misspelled option fails in `tsc`, except one with a hyphen: TypeScript accepts any
hyphenated attribute in JSX. For a prefix of your own, see the "Coming from" page of your framework.

## Scope: what ships, what stays

**Ships (35 generic primitives):** every module in the "Components" table under "Quick start".
Each is exported from the barrel and from a per-module subpath (`@statebloom/ui/button`, …), and an
element registers its tag only when you call its `define*()`.

**Stays in the application:** domain concepts, an icon catalog, custom-element registration glue and notices coupled to an app's i18n. They depend on an application's own types and modules, so they are not part of this package.

The a11y suites live with their factories. A copy-policy assertion on the date-picker's default
preset labels (for example a coercive-language scan) is not part of this package's suites, since
baking it in would force an opinion on every adopter (`design-system-authoring.md`). Its generic
a11y assertions (roles, keyboard, ARIA) are here; a copy policy belongs in the consuming
application's own tests.

## Unproven surface: no application consumer

**Read this before adopting anything in the list below.** Every primitive in this package has unit
and a11y tests and a section in the component gallery (`examples/gallery`, checked by
`pnpm check:gallery`). That is not the same as being _used_. The primitives named here are not
used by any application in this repository, only by their own tests and the gallery section, so
their API has been shaped by a test rather than by a caller, and no real mount/unmount cycle in a
real view has exercised them.

That distinction matters: a first real consumer is where lifecycle defects surface that a gallery
entry cannot show, such as an attribute set on mount but not removed on teardown, or a listener pair
leaked per instance.

- `@statebloom/ui::pagination`: unproven **here specifically**. It is _offset_ pagination
  (`page`/`pageCount`, a numbered window with ellipses), which suits a backend that pages by offset
  and returns a total count. It does not fit a cursor-paginated or virtualized list, where
  `pageCount` cannot be computed from an opaque cursor at all. That is a fact about the data source,
  **not** a doubt about the primitive: if your backend pages by offset and returns a total count,
  this is the ordinary case it was built for, and you will be its first real caller.
- `@statebloom/ui::drawer`
- `@statebloom/ui::breadcrumb`
- `@statebloom/ui::data-list`
- `@statebloom/ui::radio-card`
- `@statebloom/ui::segmented-control`
- `@statebloom/ui::accordion`
- `@statebloom/ui::resizable`
- `@statebloom/ui::select`
- `@statebloom/ui::popover`
- `@statebloom/ui::tooltip`
- `@statebloom/ui::progress`
- `@statebloom/ui::switch`
- `@statebloom/ui::otp-input`

Nothing here is deprecated and nothing here is known-broken. The claim is narrower and more useful:
these have less evidence behind them than the rest of the package, and you should be the one who
decides whether that matters to you.

## Maturity

Pre-release. Version `0.1.0`. The package is exercised by a11y and unit test suites.

`tokens.css` is a **starting-point** theme that offers no stable design-token API. There is no external
adopter yet and the shape has not been through a public breaking-change cycle: treat every export as
subject to change without a deprecation window until the package is published under
`@statebloom/*`. Token _names_ are the stable contract; token _values_ are illustrative and may
change in any `0.x` release. How a release records and ships a breaking change is decided in
[ADR-0040, the StateBloom changelog and breaking-change policy](../../adrs/0040-statebloom-changelog-and-pre-1-0-breaking-changes.md).
The site's [API reference](https://docs.statebloom.dev/api/ui/) lists the exports of this package.

## Dependencies

- **`@statebloom/view`** (dependency): `html`/`render`/`defineElement`, the
  forms base classes, and the generic `icon` mechanism. The core UI runtime.
- **`tailwind-merge`** (dependency): backs `cn`'s last-wins class merge; loads only through `@statebloom/ui/merge`. `cn`'s join is `cx` from `@statebloom/view`.
