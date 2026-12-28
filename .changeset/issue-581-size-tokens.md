---
'@statebloom/ui': minor
'@statebloom/view': minor
---

**New:** a compact density, and tokens for the size of controls and targets (#581).

- `data-density="compact"` on `<html>`, or on any element, makes the controls inside it smaller. The
  switch keeps its size, and grid rows keep the height you give them. The attribute sets Tailwind's
  `--spacing`, so your own spacing utilities inside the element tighten too.
- `--sb-control-sm`, `--sb-control-md` and `--sb-control-lg` are the minimum height of a button, a field
  and a select trigger.
- `--sb-target-min` is the smallest target: 24px (WCAG 2.2 AA, 2.5.8), and 44px where any pointer is
  coarse (AAA, 2.5.5). Grid rows and breadcrumb links do not grow with it.
- `--sb-font-body` and `--sb-font-heading` are for the text of your page. The controls take the font of
  the page around them, as before.
- The Tokens page lists every token with its default. `--spacing`, `--text-sm` and the other names of
  Tailwind that the components read are part of the interface.

**Changed:** a button and a field of the same `size` now have the same height, so they line up in a row.

| Control                                       | Before | Now  |
| --------------------------------------------- | ------ | ---- |
| Button `md`                                   | 36px   | 40px |
| Button `lg`                                   | 44px   | 48px |
| Button `sm` with only an icon                 | 28px   | 32px |
| `sb-input` `md` with a prefix or suffix addon | 42px   | 40px |
| Field of `sb-command`                         | 38px   | 40px |
| Breadcrumb link                               | 20px   | 24px |

Button `sm` with a text (32px) and fields without an addon (32, 40 and 48px) keep their height. On a touch
screen, and on a laptop that has one, controls are at least 44px high. To keep them as they were there, set
`--sb-target-min: 24px` on `:root` inside `@media (any-pointer: coarse)`.

Migration: a field, a button and a select trigger have a minimum height instead of a fixed one. If you made
a field lower with `h-8` in `root-class`, write `min-h-8`, or set `--sb-control-md`.
