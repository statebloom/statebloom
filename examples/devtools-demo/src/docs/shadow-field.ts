// The field of the docs site's "Shadow root and slots" page (site/src/pages/shadow-root.astro), a
// `docgen-example` region (site/scripts/lib/doc-examples.mjs) the page prints as is. It runs as a row of
// packages/ui/src/form-control.conformance.test.ts, beside the form controls of the packages.
// docgen-example:start field
import { defineView, html, live, nothing } from '@statebloom/view';
import { formValue } from '@statebloom/view/forms';
import { shadowRoot } from '@statebloom/view/shadow';

export const CodeField = defineView({
  tag: 'docs-code-field',
  props: { label: '' },
  formAssociated: formValue({ default: '' }),
  shadow: shadowRoot({ styles: 'input { font: inherit; }' }),
  state: (_inputs, host) => {
    // The form does not see the input, so Enter in it submits nothing by itself.
    const submitOnEnter = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      host.field.change();
      host.form?.requestSubmit();
    };
    return { field: host.field, submitOnEnter };
  },
  template: ({ field, submitOnEnter }, { label }) => html`
    <input
      aria-label=${label() || field.label()?.text || nothing}
      aria-required=${String(field.required())}
      ?disabled=${field.disabled()}
      .value=${live(field.value())}
      @input=${(event: InputEvent) => field.input((event.target as HTMLInputElement).value, event)}
      @change=${() => field.change()}
      @keydown=${submitOnEnter}
    />
  `,
});
// docgen-example:end field
