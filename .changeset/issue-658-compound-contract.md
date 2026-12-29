---
'@statebloom/view': minor
---

**Breaking:** a write of `type` or `collapsible` on `sb-accordion`, `type` or `orientation` on `sb-toggle-group`, `orientation`, `min`, `max` or `step` on `sb-resizable`, and `value` on `sb-accordion-item`, `sb-radio`, `sb-select-item` and `sb-toggle` no longer writes the attribute; reading the property gives the new value. Migration: read the property to get the value, and select in CSS or a query by something you wrote in markup.

The compound elements report a value they cannot use as the other elements do (`SB302`), in development and once per element and value, and use the default: `type` and `orientation` of `sb-accordion`, `sb-toggle-group` and `sb-resizable`, `value`, `min`, `max` and `step` of `sb-resizable`, `placement` of `sb-menu`, `sb-context-menu` and `sb-tooltip`, `align` of `sb-popover` and `duration` of `sb-toaster`. **Breaking:** a number of `sb-resizable` with a unit, such as `min="20%"`, and a `step` of zero or less are such values. Migration: write a plain number, and a `step` above zero ([#658](https://github.com/statebloom/statebloom/issues/658)).
