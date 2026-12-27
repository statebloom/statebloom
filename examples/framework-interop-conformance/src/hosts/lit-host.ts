// The Lit host.
//
// The host is a real `LitElement` (one registered class, one instance per mount) rendering
// `lit-html` templates, so "host render" is a genuine reactive update of a Lit component, not a bare
// `render()` call. The embedded StateBloom tag is a parameter, so templates are built with
// `lit/static-html.js`.
//
// Lit is the one host with a declarative way to every channel: `.prop=${v}` always writes a DOM
// property, before and after the tag is defined (an own data property on a not-yet-upgraded
// element, which is what `defineView`'s pre-upgrade replay consumes), and `@name=${fn}` registers
// the verbatim event name. Nothing intercepts an `on*`-named property, so `.onCountChange` is
// delivered as a property and no element reference is needed.
import { LitElement, nothing, render } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { ref } from 'lit/directives/ref.js';
// Only tag and binding names this suite declares itself are made static; no value from a page or a user.
// ast-grep-ignore: unsafe-directive-import
import { html, unsafeStatic } from 'lit/static-html.js';
import { mountLitComponent } from '../components/hosts/lit.js';
import { createProbeRecord, listenerFor, readerFor } from './event-probe.js';
import type {
  EventProbeHandle,
  EventProbeMountOptions,
  EventSubscriptionForm,
  EventSubscriptionSupport,
  HostAdapter,
  HostHandle,
  HostInputs,
  HostMountOptions,
} from '../spec/types.js';

interface LitProbe {
  authorChild: HTMLElement | null;
  authorChildClicks: number;
  boundCount: number;
  element: HTMLElement | null;
  emissions: number[];
  renderCount: number;
}

// `lit` exports no `package.json` and no `version`; `lit-html` (installed by `lit` at the same
// release) announces its version on a well-known global when it loads, which is what is reported.
function litVersion(): string {
  const versions: unknown = Reflect.get(globalThis, 'litHtmlVersions');
  const first: unknown = Array.isArray(versions) ? versions[0] : undefined;
  if (typeof first !== 'string') throw new Error('lit-host: lit-html announced no version');
  return first;
}

const LIT_HOST_TAG = 'sb-lit-interop-host-6210';

class LitInteropHost extends LitElement {
  static override properties = {
    count: { state: true },
    inputs: { state: true },
    tag: { attribute: false },
    tick: { state: true },
  };

  // `declare` emits no class field: a native field would shadow the reactive accessors Lit installs
  // for `static properties`, and the update would never be requested.
  declare count: number;
  declare inputs: HostInputs;
  declare tag: string;
  declare tick: number;
  probe!: LitProbe;

  constructor() {
    super();
    this.count = 0;
    this.tag = '';
    this.tick = 0;
  }

  // Stable identity, created once, the requirement the React host meets with `useCallback`.
  readonly onCountChange = (value: number): void => {
    this.probe.emissions.push(value);
    this.probe.boundCount = value;
    this.count = value;
  };

  // Render into the light DOM: the specification reads the embedded element and its author child
  // through the container, and a shadow root would hide them from `env.createContainer()` queries.
  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override render(): unknown {
    this.probe.renderCount += 1;
    void this.tick;
    if (!this.inputs.present) {
      this.probe.element = null;
      this.probe.authorChild = null;
      return nothing;
    }
    const tag = unsafeStatic(this.tag);
    const inputs = this.inputs;
    return keyed(
      inputs.instanceKey,
      html`<${tag}
        .config=${inputs.config}
        .count=${this.count}
        .label=${inputs.label}
        .onCountChange=${this.onCountChange}
        ${ref((node) => {
          this.probe.element = (node as HTMLElement | undefined) ?? null;
        })}
        ><button
          data-testid="author-child"
          type="button"
          @click=${() => {
            this.probe.authorChildClicks += 1;
          }}
          ${ref((node) => {
            this.probe.authorChild = (node as HTMLElement | undefined) ?? null;
          })}
        >
          Edit
        </button></${tag}
      >`
    );
  }
}

if (customElements.get(LIT_HOST_TAG) === undefined) {
  customElements.define(LIT_HOST_TAG, LitInteropHost);
}

/** A Lit update is asynchronous (a microtask); awaiting `updateComplete` until it settles makes
 * "the host has finished rerendering" a fact, including the update the element's own callback
 * queues while that update commits. */
async function settle(host: LitInteropHost): Promise<void> {
  while (!(await host.updateComplete)) {
    // `updateComplete` resolves false when another update was requested during this one.
  }
}

export function createLitAdapter(): HostAdapter {
  return {
    eventSubscription: createLitEventProbe(),
    // Measured, not reasoned; see the note on `HostAdapter.maxHostRendersPerClick`. Two template
    // evaluations: the click's own state write, then the host-state write-back.
    maxHostRendersPerClick: 1,
    maxTemplateRunsPerClick: 2,
    async mount(container: HTMLElement, options: HostMountOptions): Promise<HostHandle> {
      const probe: LitProbe = {
        authorChild: null,
        authorChildClicks: 0,
        boundCount: 0,
        element: null,
        emissions: [],
        renderCount: 0,
      };
      const host = document.createElement(LIT_HOST_TAG) as LitInteropHost;
      host.probe = probe;
      host.tag = options.tag;
      host.inputs = options.initial;
      container.append(host);
      await settle(host);

      const drive = async (mutate: () => Promise<void> | void): Promise<void> => {
        await mutate();
        await settle(host);
      };

      return {
        authorChild: () => probe.authorChild,
        authorChildClicks: () => probe.authorChildClicks,
        boundCount: () => probe.boundCount,
        element: () => probe.element,
        emissions: () => probe.emissions,
        hostRenderCount: () => probe.renderCount,
        interact: (action) => drive(action),
        rerender: () =>
          drive(() => {
            host.tick += 1;
          }),
        unmount: () =>
          drive(() => {
            host.remove();
          }),
        update: (patch) =>
          drive(() => {
            host.inputs = { ...host.inputs, ...patch };
          }),
        writeBack: (value) =>
          drive(() => {
            probe.boundCount = value;
            host.count = value;
          }),
      };
    },
    mountComponent: mountLitComponent,
    name: 'lit',
    propertyChannel:
      '`.prop=${value}` binding — Lit always writes a DOM property, before and after the tag is defined (an own data property on a not-yet-upgraded element); `.onCountChange=${fn}` delivers the callback as a property because Lit never reads an `on*` name as an event',
    version: litVersion(),
  };
}

// ---------------------------------------------------------------------------------------------
// Lit's declarative custom-event subscription: `@name=${fn}` registers the verbatim name, case and
// colons preserved, so all four declared shapes are reachable with one spelling.
// ---------------------------------------------------------------------------------------------

export const LIT_EVENT_FORMS: readonly EventSubscriptionForm[] = [
  { authoredAs: '@count-change=${fn}', binding: '@count-change', reaches: 'count-change' },
  { authoredAs: '@CountChange=${fn}', binding: '@CountChange', reaches: 'CountChange' },
  { authoredAs: '@countchange=${fn}', binding: '@countchange', reaches: 'countchange' },
  { authoredAs: '@overlay:close=${fn}', binding: '@overlay:close', reaches: 'overlay:close' },
];

export function createLitEventProbe(): EventSubscriptionSupport {
  return {
    forms: LIT_EVENT_FORMS,
    inexpressible: [],
    async mount(
      container: HTMLElement,
      options: EventProbeMountOptions
    ): Promise<EventProbeHandle> {
      const record = createProbeRecord();
      let element: HTMLElement | null = null;
      const tag = unsafeStatic(options.tag);
      const binding = unsafeStatic(options.form.binding);

      render(
        html`<${tag}
          ${binding}=${listenerFor(record, options)}
          ${ref((node) => {
            element = (node as HTMLElement | undefined) ?? null;
          })}
        ></${tag}>`,
        container
      );
      await Promise.resolve();

      return {
        element: () => element,
        received: readerFor(record),
        unmount: async () => {
          render(nothing, container);
          await Promise.resolve();
        },
      };
    },
  };
}
