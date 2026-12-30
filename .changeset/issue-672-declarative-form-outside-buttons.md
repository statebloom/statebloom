---
'@statebloom/ui': minor
'@statebloom/view': patch
'create-statebloom': patch
---

`sb-declarative-form` and `declarativeForm()` can leave their buttons to the page, such as the footer of
a dialog: `hideActions` (`hide-actions`) draws none, and `formId` (`form-id`) gives the form the id that a
button names in its `form` attribute. The new read-only `loading` property and `loading-change` event say
when a commit is in flight. A form reset is now ignored during a commit. The edit dialog of a new project
keeps Save and Cancel in its footer (#672).

`FormAssociatedElement` has a protected `onPointerDown` for a subclass to pass on a press on such a button.
