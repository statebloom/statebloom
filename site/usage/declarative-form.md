```html
<sb-declarative-form submit-label="Save"></sb-declarative-form>
```

The fields, the starting values and the two functions are properties. The form shows nothing until it has them.

```ts
import { defineDeclarativeForm } from '@statebloom/ui/forms';

defineDeclarativeForm(); // registers <sb-declarative-form>

const form = document.querySelector('sb-declarative-form')!;
Object.assign(form, {
  fields: [{ kind: 'input', label: 'Title', name: 'title' }],
  initialValues: { title: task.title },
  parse: (draft) => taskSchema.safeParse(draft),
  commit: (value) => save(value),
});
```

Without scripts there is no form: its fields are script, and so are the checks and the save. Where it has to work, write a `<form>` of your own in a `<noscript>` beside the element, and check what it sends on the server.

```html
<sb-declarative-form submit-label="Save"></sb-declarative-form>
<noscript>
  <form method="post" action="/tasks/42">
    <label>Title <input name="title" required /></label>
    <button>Save</button>
  </form>
</noscript>
```

## Framework

React 19 writes each property as it is.
