---
'@statebloom/ui': minor
---

**Breaking:** `variant` now means only visual weight (`primary`, `outline`, `ghost`, `subtle`) in
every primitive, so the three options that used it for something else are renamed:

| Old                                                      | New                                            |
| -------------------------------------------------------- | ---------------------------------------------- |
| `variant: 'default'` of `<sb-checkbox>`                  | `layout: 'inline'`                             |
| `variant: 'card'` of `<sb-checkbox>`                     | `layout: 'card'`                               |
| `CheckboxGroupOptions.variant`                           | `CheckboxGroupOptions.layout` (same values)    |
| `CheckboxVariant`                                        | `CheckboxLayout`                               |
| `ErrorStateOptions.variant: 'page' \| 'banner'`          | `ErrorStateOptions.layout: 'page' \| 'banner'` |
| `ErrorStateVariant`                                      | `ErrorStateLayout`                             |
| `SkeletonOptions.variant: 'text' \| 'block' \| 'circle'` | `SkeletonOptions.shape` (same values)          |
| `SkeletonVariant`                                        | `SkeletonShape`                                |

`input`, `textarea` and `selectTriggerClass()` take a `size` of `sm`, `md` (the default and the
current look) or `lg`: `input` and the select trigger are 32px, 40px and 48px tall. New types:
`InputSize`, `TextareaSize`, `SelectSize`. A subtle `button` in the `info`, `success`, `warning` or
`destructive` tone now changes its background on hover (it used to keep the same colour). Every
button moves down 1px while pressed and takes its hover background, and the menubar item, the
accordion trigger and the resizable step button take their hover background while pressed.
`skeleton()` stops pulsing under `prefers-reduced-motion: reduce`. Migration: rename `variant` to
`layout` on `<sb-checkbox>`, `checkboxGroup()` and `errorState()`, and to `shape` on
`skeleton()`; replace a checkbox `variant: 'default'` with `layout: 'inline'` or drop it (#84).
