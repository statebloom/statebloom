Write the `<input type="file">` yourself. It owns its files and their submission, and it works before
scripts load. The element styles it and adds the list of files, the hint and the messages.

```html
<form method="post" enctype="multipart/form-data">
  <sb-file-input hint="PDF, up to 5 MB each" max-size="5000000">
    <label for="docs">Attachments</label>
    <input type="file" id="docs" name="docs" accept=".pdf" multiple />
  </sb-file-input>
</form>
```

The input can also stand inside its `<label>`:

```html
<sb-file-input>
  <label>Attachments <input type="file" name="docs" multiple /></label>
</sb-file-input>
```

**A hint or a server error that shows without scripts** is a `<p>` of your own inside the tag, outside the
`<label>`, named by the control's `aria-describedby`. Leave out `hint=` and `error-message=` for that text, or it shows
twice. For a refused value, write `invalid` on the tag, `aria-invalid="true"` on the control, and the error
last.

```html
<sb-file-input invalid>
  <label for="cv">CV</label>
  <input type="file" id="cv" name="cv" aria-invalid="true" aria-describedby="cv-hint cv-error" />
  <p id="cv-hint">PDF, up to 5 MB.</p>
  <p id="cv-error">The file was not a PDF.</p>
</sb-file-input>
```

Or write attributes, and the element renders the field. Nothing shows before scripts load.

```html
<sb-file-input label="Attachments" name="docs" accept=".pdf" multiple max-size="5000000">
</sb-file-input>
```

```ts
import { defineFileInput } from '@statebloom/ui/file-input';

defineFileInput(); // registers <sb-file-input>
```

**The server must check every file again.** `accept`, `max-size` and `max-files` help the user and protect
nothing: a request can be sent without this page. The type the browser reports comes from the ending of the
name. Decide by the content, and do not use the submitted name as a path or put it into HTML unescaped.

## Framework
