---
'@statebloom/lint-preset': minor
'@statebloom/view': minor
'create-statebloom': patch
---

**Breaking:** `ast-grep scan` now fails on unsafe bindings (#574). Four new error rules in `@statebloom/lint-preset`: `event-handler-attribute` (SB210, a value in an `on*` attribute), `unmarked-markup-binding` (SB211, `srcdoc`, `.innerHTML`, `.outerHTML` or script text without `trustedHtml()`), `unmarked-script-address` (SB212, a `<script>` address without `trustedUrl()`) and `unsafe-directive-import` (SB213, lit-html's `unsafeHTML`, `unsafeSVG`, `unsafeMathML` or `unsafeStatic`). `statebloom-help` knows the four codes, and a new project from `create-statebloom` runs the rules in `npm run lint`. URL attributes are not linted; `render()` checks them. Migration: bind handlers with `@click=${handler}`, wrap markup your application wrote or sanitized in `trustedHtml()`, or put `// ast-grep-ignore: <rule-id>` above a line you keep.
