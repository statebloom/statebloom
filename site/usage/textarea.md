Write the `<textarea>` yourself. It owns its value, and it works before scripts load.

```html
<sb-textarea hint="Markdown works">
  <label>Note <textarea name="note" rows="4"></textarea></label>
</sb-textarea>
```

**A hint or a server error that shows without scripts** is a `<p>` of your own inside the tag, outside the
`<label>`, named by the control's `aria-describedby`. Leave out `hint=` and `error-message=` for that text, or it shows
twice. For a refused value, write `invalid` on the tag, `aria-invalid="true"` on the control, and the error
last.

```html
<sb-textarea invalid>
  <label
    >Note
    <textarea name="note" aria-invalid="true" aria-describedby="note-hint note-error"></textarea
  ></label>
  <p id="note-hint">Markdown works.</p>
  <p id="note-error">Write a note.</p>
</sb-textarea>
```

Or write attributes, and the element renders the field. Nothing shows before scripts load.

```html
<sb-textarea label="Note" name="note" rows="4"></sb-textarea>
```

```ts
import { defineTextarea } from '@statebloom/ui/textarea';

defineTextarea(); // registers <sb-textarea>
```

## Framework
