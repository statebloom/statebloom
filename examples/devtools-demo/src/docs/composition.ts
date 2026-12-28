// The code samples of the docs site's "Composition and context" and "Lifecycle and controllers"
// pages (site/src/pages/composition.astro, site/src/pages/controllers.astro), each a
// `docgen-example` region (site/scripts/lib/doc-examples.mjs) the page prints as is.
// composition.test.ts checks what the pages say each one does.
import { defineView, effect, html, signal } from '@statebloom/view';
import { ContextProvider, consume, createContext } from '@statebloom/view/context';
import type { ReactiveController, ReactiveControllerHost } from '@statebloom/view/controllers';

// docgen-example:start context
type Density = 'compact' | 'comfortable';
const DensityContext = createContext<Density>('docs-density');

export const DensityRoot = defineView({
  tag: 'docs-density-root',
  state: (_inputs, host) => {
    const density = signal<Density>('comfortable');
    new ContextProvider(host, () => host, DensityContext, density);
    return { density };
  },
  template: ({ density }, { content }) => html`
    <button
      type="button"
      @click=${() => density.set(density() === 'compact' ? 'comfortable' : 'compact')}
    >
      Toggle density
    </button>
    ${content}
  `,
});

export const DensityLabel = defineView({
  tag: 'docs-density-label',
  state: (_inputs, host) => ({ density: consume(host, () => host, DensityContext) }),
  template: ({ density }) => html`<p>Density: ${density() ?? 'not provided'}</p>`,
});

// In a page: <docs-density-root><docs-density-label></docs-density-label></docs-density-root>
// docgen-example:end context

// docgen-example:start controller
export class ClockController implements ReactiveController {
  readonly now = signal(new Date());
  private timer = 0;

  constructor(host: ReactiveControllerHost) {
    host.addController(this);
  }

  hostConnected(): void {
    this.timer = setInterval(() => this.now.set(new Date()), 1000);
  }

  hostDisconnected(): void {
    clearInterval(this.timer);
  }
}

export const ClockView = defineView({
  tag: 'docs-clock',
  state: (_inputs, host) => ({ clock: new ClockController(host) }),
  template: ({ clock }) => html`<time>${clock.now().toISOString()}</time>`,
});
// docgen-example:end controller

// docgen-example:start add-disposer
export const Stopwatch = defineView({
  tag: 'docs-stopwatch',
  state: (_inputs, host) => {
    const seconds = signal(0);
    host.addDisposer(
      effect(() => {
        const id = setInterval(() => seconds.set(seconds.peek() + 1), 1000);
        return () => clearInterval(id);
      })
    );
    return { seconds };
  },
  template: ({ seconds }) => html`<p>${seconds()} s</p>`,
});
// docgen-example:end add-disposer
