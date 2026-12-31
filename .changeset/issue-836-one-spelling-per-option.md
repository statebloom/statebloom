---
'@statebloom/view': minor
'@statebloom/ui': minor
---

One spelling for each option and callback that means the same (#836). Nothing was published, so there are no aliases.

| Old                                                    | New                                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------------------ |
| `type="single"` on `sb-accordion`, `sb-toggle-group`   | no attribute                                                             |
| `type="multiple"` on `sb-accordion`, `sb-toggle-group` | `multiple`                                                               |
| `AccordionContext.type`                                | `AccordionContext.multiple`                                              |
| `icon(name, { ariaLabel })`                            | `icon(name, { label })`                                                  |
| `field({ help, error })`, `fieldA11y({ help, error })` | `field({ hint, errorMessage })`                                          |
| `formClasses.help`, generated id `<id>-help`           | `formClasses.hint`, `<id>-hint`                                          |
| `formErrorSummary({ title })`                          | `formErrorSummary({ heading })`                                          |
| `align="start\|center\|end"` on `sb-popover`           | `placement="bottom-start\|bottom\|bottom-end"`                           |
| `onActivate` of `createTable`, `createVirtualList`     | `onRowActivate`                                                          |
| `onSelect` of `createTable`, `createVirtualList`       | `onCursorChange`                                                         |
| `onSort` of `createTable`                              | `onSortChange`                                                           |
| `ErrorStateActionDetail`                               | `ErrorStateActionActivateDetail`                                         |
| an unnamed type                                        | `DeclarativeFormDraftChangeDetail`, `DeclarativeFormLoadingChangeDetail` |
