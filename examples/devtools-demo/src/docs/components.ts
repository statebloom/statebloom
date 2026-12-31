// The code samples of the docs site's "Defining components" page
// (site/src/pages/defining-components.astro), each a `docgen-example` region (site/scripts/lib/
// doc-examples.mjs) the page prints as is. components.test.ts checks what the page says each one
// does.
import {
  defineView,
  eventType,
  html,
  onRenderError,
  type ElementOf,
  type Renderable,
} from '@statebloom/view';

// docgen-example:start inputs
interface Member {
  name: string;
}

export const MemberCard = defineView({
  tag: 'docs-member-card',
  props: { heading: 'Member' }, // an attribute: <docs-member-card heading="Owner">
  properties: {
    member: { name: '' } as Member, // an object, set as a property
    roles: [] as string[], // an array
    footer: null as Renderable, // content to render
  },
  events: { select: eventType<{ name: string }>() },
  state: (_inputs, host) => ({ select: (name: string) => host.emit('select', { name }) }),
  template: ({ select }, { heading, member, roles, footer }) => html`
    <article>
      <h3>${heading()}: ${member().name}</h3>
      <p>${roles().join(', ')}</p>
      <button type="button" @click=${() => select(member().name)}>Select</button>
      ${footer()}
    </article>
  `,
});
// docgen-example:end inputs

/** Create a member card in `container` the way the page shows; `onSelect` hears its event. */
export function showMemberCard(container: HTMLElement, onSelect: (name: string) => void) {
  // docgen-example:start use-inputs
  const card = document.createElement('docs-member-card') as ElementOf<typeof MemberCard>;
  card.setAttribute('heading', 'Owner');
  card.member = { name: 'Ada' };
  card.roles = ['admin', 'billing'];
  card.addEventListener('select', (event) => {
    onSelect((event as CustomEvent<{ name: string }>).detail.name);
  });
  container.append(card);
  // docgen-example:end use-inputs
  return card;
}

// docgen-example:start content
export const Panel = defineView({
  tag: 'docs-panel',
  props: { heading: '' },
  state: () => ({}),
  template: (_state, { heading, content }) => html`
    <section>
      <h3>${heading()}</h3>
      ${content}
    </section>
  `,
});

// In a page: <docs-panel heading="Profile"><button type="button">Edit</button></docs-panel>
// docgen-example:end content

// docgen-example:start fallback
interface Invoice {
  customer: { name: string };
}

export const InvoiceRow = defineView({
  tag: 'docs-invoice-row',
  properties: { invoice: null as Invoice | null },
  state: () => ({}),
  template: (_state, { invoice }) => html`<p>${invoice()!.customer.name}</p>`,
  // Shown while the template throws, as it does for an invoice without a customer.
  fallback: () => html`<p>This invoice cannot be shown.</p>`,
});
// docgen-example:end fallback

/** Report the render errors of the page to `report`, as an application does once where it starts. */
export function reportRenderErrors(report: (error: unknown, tag: string) => void): () => void {
  // docgen-example:start on-render-error
  const stop = onRenderError((error, element) => report(error, element.localName));
  // docgen-example:end on-render-error
  return stop;
}
