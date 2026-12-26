---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** while a submit is in flight, `DeclarativeFormElement` no longer sets native `disabled` on its fields, Cancel and Submit. Disabling the focused control dropped focus to `<body>`. Each control now gets `aria-disabled="true"` and takes no input: a text, textarea or number field is `readonly`, a checkbox click and a select change are undone, Cancel does nothing and a second submit is refused. The configuration's `disabled` and a disabled `<fieldset>` still disable natively. Migration: a stylesheet that styled in-flight controls with `:disabled` uses the host's `:state(loading)` instead (#57).

**Breaking:** `FormAssociatedElement.updateDraft(patch)` clears the errors of the fields named in `patch` and any form-level error, not every field's error. The other fields stay marked invalid, and the summary is recomputed from them ("Review the highlighted fields." while two or more remain, the field's own message when one remains). Migration: a subclass that relied on any edit clearing every error calls `setDraft` instead, which still clears them all (#57).

A failed submit, from `parseDraft` or from `commitValue`, now moves focus to the first invalid control, or to the form-level summary (`tabindex="-1"`) when no control is invalid (#57).
