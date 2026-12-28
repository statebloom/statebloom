// The code sample of the "A field of your own" section of the docs site's Forms page
// (site/src/pages/forms.astro), a `docgen-example` region (site/scripts/lib/doc-examples.mjs) the page
// prints as is. It runs as a row of packages/ui/src/form-control.conformance.test.ts, beside the form
// controls of the packages.
// docgen-example:start rating
import { defineView, html, nothing, resolveTextDirection } from '@statebloom/view';
import { formValue } from '@statebloom/view/forms';

const STARS = [1, 2, 3, 4, 5];

export const StarRating = defineView({
  tag: 'docs-star-rating',
  props: { label: '' },
  formAssociated: formValue({
    default: 0,
    // 0 is "not rated": it submits nothing and fails `required`.
    isEmpty: (stars) => stars === 0,
    submit: (stars) => (stars === 0 ? null : String(stars)),
    control: '[role="radio"][tabindex="0"]',
  }),
  state: (_inputs, host) => {
    const { field } = host;
    field.validate(() =>
      field.value() > STARS.length
        ? { flags: { rangeOverflow: true }, message: `Give at most ${STARS.length} stars.` }
        : null
    );
    // As in a group of native radio buttons, an arrow key moves the focus and chooses.
    const onKeydown = (event: KeyboardEvent) => {
      const forward = resolveTextDirection(host) === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
      const by = ['ArrowDown', forward].includes(event.key) ? 1 : -1;
      if (!event.key.startsWith('Arrow') || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      const stars = ((Math.max(field.value(), 1) - 1 + by + STARS.length) % STARS.length) + 1;
      field.choose(stars);
      host.querySelectorAll<HTMLElement>('[role="radio"]')[stars - 1]?.focus();
    };
    return { field, onKeydown };
  },
  template: ({ field, onKeydown }, { label }) => html`
    <div
      role="radiogroup"
      aria-label=${label() || field.label()?.text || nothing}
      aria-required=${String(field.required())}
      @keydown=${onKeydown}
    >
      ${STARS.map(
        (star) =>
          html`<button
            type="button"
            role="radio"
            aria-label=${star === 1 ? '1 star' : `${star} stars`}
            aria-checked=${String(field.value() === star)}
            tabindex=${star === (STARS.includes(field.value()) ? field.value() : 1) ? 0 : -1}
            ?disabled=${field.disabled()}
            @click=${() => field.choose(star)}
          >
            ${star <= field.value() ? '★' : '☆'}
          </button>`
      )}
    </div>
  `,
});
// docgen-example:end rating
