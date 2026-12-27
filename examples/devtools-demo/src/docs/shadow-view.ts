// The callout of the docs site's "Shadow root and slots" page (site/src/pages/shadow-root.astro), a
// `docgen-example` region (site/scripts/lib/doc-examples.mjs) the page prints as is.
// packages/ui/src/shadow-view.test.ts checks what the page says about it, in the three engines.
// docgen-example:start callout
import { defineView, html, signal } from '@statebloom/view';
import { shadowRoot } from '@statebloom/view/shadow';

const styles = `
  :host { display: block; padding: 1rem; border: 1px solid var(--sb-border); }
  :host(:state(closed)) { border-style: dashed; }
  header { display: flex; gap: 1rem; }
  ::slotted([slot='heading']) { flex: 1; margin: 0; }
  button { font: inherit; color: inherit; background: none; border: 1px solid; }
  button:focus-visible { outline: 2px solid var(--sb-focus-ring); outline-offset: 2px; }
  @media (forced-colors: active) {
    button:focus-visible { outline-color: Highlight; }
  }
`;

export const Callout = defineView({
  tag: 'docs-callout',
  cssStates: { closed: false },
  shadow: shadowRoot({ styles }),
  state: (_inputs, host) => {
    const open = signal(true);
    const toggle = () => {
      open.set(!open());
      host.cssStates.set('closed', !open());
    };
    return { open, toggle };
  },
  template: ({ open, toggle }) => html`
    <header>
      <slot name="heading"></slot>
      <button type="button" aria-expanded=${String(open())} @click=${toggle}>Details</button>
    </header>
    <div part="body" ?hidden=${!open()}><slot>No details.</slot></div>
  `,
});
// docgen-example:end callout
