---
'@statebloom/ui': minor
---

A `required` `<sb-checkbox-group>` says so to assistive technology (#883): its accessible name ends with the
word "required", or its description has the word when a `<label>` outside names it. Only the ` *` showed it
before. A test that finds the group by its exact name needs the new one, such as `Plans required`.

The `checkboxGroup` group of the message catalog has the new message `required`. A translation typed with
`MessageCatalog` needs it.
