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

Keep the label apart from the input like this: VoiceOver with Safari does not say the name of a file input
that is inside its `<label>`. That form works too:

```html
<sb-file-input>
  <label>Attachments <input type="file" name="docs" multiple /></label>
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
