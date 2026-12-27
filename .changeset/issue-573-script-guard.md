---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** `render()` refuses a bound value that would run as script (#573). It refuses a `javascript:` or `vbscript:` URL in a link, form target or frame, every value of an `on*` attribute, every value of `srcdoc`, `.innerHTML`, `.outerHTML` and the text of a `<script>`, and every value in the address of a `<script>` (`src`, or `href` in SVG), relative ones included. Development builds throw the new diagnostic SB209. Production builds write something that does nothing, and a form whose `action` was refused submits nothing. The grid's `rowAttrs` and the `attrs` of `button()` are checked too. `data:` URLs still pass everywhere but in the address of a `<script>`; `safeUrl()` refuses them. Migration: bind handlers with `@click=${handler}`, wrap markup that your application wrote or sanitized in `trustedHtml()`, and wrap a script URL or the address of a `<script>` in `trustedUrl()`.

New `trustedHtml(value)` and `trustedUrl(value)` in `@statebloom/view` and `@statebloom/view/view`, and `setCheckedAttribute(element, name, value)` in `@statebloom/view/element` for a component that takes attribute names from its caller.

Two writes in one handler now cause one update in three more cases: a handler that a directive returns, a handler in a template that `guard` or `until` returns, and a handler in a `Set` of templates.
