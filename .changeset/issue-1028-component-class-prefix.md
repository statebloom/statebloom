---
'@statebloom/ui': minor
'@statebloom/view': minor
'create-statebloom': patch
---

**Breaking:** the classes of the components start with `sb:`, as in `sb:px-4` (#1028). `styles.css` has rules for those, for the `sb-` layout classes and for no others, so it no longer restyles a page that has a `.container`, `.collapse` or `.hidden` of its own, and such a rule of the page does not reach a component. It sets `box-sizing: border-box` only on elements that carry one of its classes, and its keyframes are `sb-spin` and `sb-pulse`. This covers what `buttonClass()`, `iconClass()`, `visuallyHiddenClass()` and the other class functions return.

In a Tailwind build, `@statebloom/ui/variants.css` is now required, since it declares the `sb:` variant. The rules of those classes have no specificity there, so a utility you pass through `class` wins without `@statebloom/ui/merge` too.

Migration: with Tailwind, import `@statebloom/ui/variants.css` in your CSS entry; with `@statebloom/view` alone, add `@custom-variant sb (:where(&));`. If your page borrowed a utility from `styles.css`, write that rule yourself, and `box-sizing: border-box` too if it relied on it. Where you wrote a rule for `.sr-only` because of `visuallyHiddenClass()` or `skipLink()`, write it for `.sb\:sr-only`. Select the parts of a component by element name, `data-*` attribute or your own class, never by a utility class.
