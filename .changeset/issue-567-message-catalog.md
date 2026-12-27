---
'@statebloom/view': minor
'@statebloom/ui': minor
---

All text that the elements show or announce themselves is in one typed catalog (#567). Translate it with
`provideMessages((locale) => translation)` from the new entry point `@statebloom/view/messages`, and set the
`messageLocale` signal when the user changes the language: mounted elements follow at once, the errors
of a form included. Type a translation as `MessageCatalog`, from `@statebloom/ui/messages` if you use
`@statebloom/ui`, and `tsc` reports a missing message. An application in English does nothing, and a
bundle has the text of the elements it uses only. No translations ship.

- Every element with built-in text has a `messages` property that overrides it for that element. The
  functions that render or open one (`breadcrumb()`, `checkboxGroup()`, `command()`, `dialog()`,
  `drawer()`, `pagination()`, `spinner()`, `createTable()`) take a `messages` option, as `rejectNotice()`
  and `syncStatus()` do.
- `<sb-date-picker>` without a `locale` formats dates in `messageLocale` when it is set.
- `cancelLabel` of `<sb-declarative-form>` is optional.
- Development warns once per page (SB407) when `<html lang>` is not English and an English text is used.

**Breaking:** `configureDefaultFormMessages`, `refreshMountedForms`, `configureDefaultOverlayMessages` and
`refreshMountedOverlays` are gone. Migration: return the text from `provideMessages`, in the groups
`form`, `overlay` (`closeDialog` is now `close`) and `toaster` (`dismiss`; `notifications` is now
`region`). Set `messageLocale` where you called a refresh function. `OverlayMessages` is exported from
`@statebloom/view/messages`.

**Breaking:** the protected method `messages()` of `FormAssociatedElement` is gone. Migration: read
`this.text`, and set the `messages` property in place of an override.

**Breaking:** these options are gone. Migration: set the message named after the arrow, through `messages`
or a translation.

- Combobox and command: `moreLabel` → `more`, `resultsLabel` → `results`. `DEFAULT_EMPTY_LABEL` and
  `defaultResultsLabel` are no longer exported.
- `createTable()` and `<sb-table>`: `sortDescription` → `sort`.
- `pagination()`: `prevLabel` → `previousPage`, `prevText` → `previous`, `nextLabel` → `nextPage`,
  `nextText` → `next`.
- `<sb-date-picker>`: `clearLabel` → `clear`, `formatHint` → `formatHint`, `incompleteRangeMessage` →
  `incompleteRange`, `invalidFormatMessage` → `invalidFormat`, `invalidLabel` → `invalidValue`,
  `nextMonthLabel` → `nextMonth`, `openLabel` → `chooseDate`, `outOfRangeMessage` → `outOfRange` (a
  function), `previousMonthLabel` → `previousMonth`, `rangeSelectedMessage` → `rangeSelected`,
  `reversedRangeMessage` → `reversedRange`.

**Breaking:** `MessageSource` is exported from `@statebloom/view/messages` and no longer from
`@statebloom/view/element`, and its `read()` takes the override of an element. `SwitchMessages` is
`ControlMessages`. Migration: change the import, and create a source with `messageSource()`.
