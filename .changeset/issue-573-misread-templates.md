---
'@statebloom/view': patch
---

`render()` refuses the values after markup that lit-html and the browser read differently (#573). The browser ends a comment at `--!>`, `<!-->` and `<!--->`, and lit-html only at `-->`. In a template with such a comment every later value could move to another place, so a text from data that was bound to `title` could be written to `href` and run as script without a check. The same is true after `</>`, after CDATA, after a tag inside `<!…>` or `<?…>`, after an end tag of a `<script>`, `<style>`, `<textarea>` or `<title>` in another case, and for an attribute bound in the text of an `<iframe>`. Development builds throw SB209 with the text of the template, and production builds write none of these values. `trustedHtml()` and `trustedUrl()` do not allow them. Migration: end a comment with `-->`, and correct the markup the message shows.
