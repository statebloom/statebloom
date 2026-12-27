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

## Framework

React 19 writes each property as it is.

```tsx
<sb-declarative-form
  submit-label="Save"
  fields={fields}
  initialValues={initialValues}
  parse={parse}
  commit={save}
  onform-cancel={close}
/>
```
