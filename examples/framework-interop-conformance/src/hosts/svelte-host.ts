// The Svelte 5 host adapter: the imperative wrapper around `SvelteInteropHost.svelte`.
//
// Svelte 5's `mount`/`unmount`/`tick` are the public driving API. All reactive state lives inside the
// component (runes are only available there); this file reaches it through the controller the
// component publishes on the probe at init.
import { mount, tick, unmount } from 'svelte';
// Svelte's client build exports no `VERSION` (only `svelte/compiler` does, and that is a build-time
// module that does not belong in a browser bundle), so the version reported in the matrix is read
// from the installed package's own manifest, which `svelte`'s `exports` map does expose.
import sveltePackage from 'svelte/package.json';
import SvelteEventProbe from './SvelteEventProbe.svelte';
import SvelteInteropHost from './SvelteInteropHost.svelte';
import { mountSvelteComponent } from '../components/hosts/svelte.js';
import { createProbeRecord, listenerFor, readerFor } from './event-probe.js';
import type { SvelteHostProbe } from './svelte-probe.js';
import type {
  EventProbeHandle,
  EventProbeMountOptions,
  EventSubscriptionForm,
  EventSubscriptionSupport,
  HostAdapter,
  HostHandle,
  HostMountOptions,
} from '../spec/types.js';

export function createSvelteAdapter(): HostAdapter {
  return {
    eventSubscription: createSvelteEventProbe(),
    // Measured, not reasoned; see the note on `HostAdapter.maxHostRendersPerClick`. Svelte
    // coalesces the callback's `$state` write into one effect run on the next tick.
    maxHostRendersPerClick: 1,
    // Two: the internal-state write evaluates the template once, the write-back once more.
    maxTemplateRunsPerClick: 2,
    async mount(container: HTMLElement, options: HostMountOptions): Promise<HostHandle> {
      const probe: SvelteHostProbe = {
        authorChild: null,
        authorChildClicks: 0,
        boundCount: 0,
        controller: null,
        element: null,
        emissions: [],
        renderCount: 0,
      };

      const instance = mount(SvelteInteropHost, {
        props: { initial: options.initial, probe, tag: options.tag },
        target: container,
      });
      await tick();

      const drive = async (mutate: () => Promise<void> | void): Promise<void> => {
        await mutate();
        await tick();
      };

      return {
        authorChild: () => probe.authorChild,
        authorChildClicks: () => probe.authorChildClicks,
        boundCount: () => probe.boundCount,
        element: () => probe.element,
        emissions: () => probe.emissions,
        hostRenderCount: () => probe.renderCount,
        interact: (action) => drive(action),
        rerender: () => drive(() => probe.controller?.forceRerender()),
        unmount: async () => {
          await unmount(instance);
        },
        update: (patch) => drive(() => probe.controller?.setInputs(patch)),
        writeBack: (value) => drive(() => probe.controller?.setCount(value)),
      };
    },
    mountComponent: mountSvelteComponent,
    name: 'svelte',
    propertyChannel:
      'declarative attribute binding for data props (Svelte writes a DOM property once the name exists on the upgraded instance), plus `bind:this` + `$effect` for the `on*`-named callback prop, which Svelte would otherwise intercept as `addEventListener`',
    version: sveltePackage.version,
  };
}

// ---------------------------------------------------------------------------------------------
// Svelte's declarative custom-event subscription.
//
// Driven through `SvelteEventProbe.svelte`, which spells the three measurable shapes out as literal
// attributes; see that file for why literals rather than a spread, and for why the namespaced shape
// is `inexpressible` rather than a form.
// ---------------------------------------------------------------------------------------------

// Measured against Svelte 5.56.9 (happy-dom leg). The rule is React's: strip `on`,
// `addEventListener` the verbatim remainder, case preserved. Svelte differs from React only in what
// can be written: a colon is its directive separator, so the namespaced shape is `inexpressible`
// below rather than a form measured to reach nothing.
export const SVELTE_EVENT_FORMS: readonly EventSubscriptionForm[] = [
  { authoredAs: 'oncount-change={fn}', binding: 'oncount-change', reaches: 'count-change' },
  { authoredAs: 'onCountChange={fn}', binding: 'onCountChange', reaches: 'CountChange' },
  { authoredAs: 'oncountchange={fn}', binding: 'oncountchange', reaches: 'countchange' },
];

export function createSvelteEventProbe(): EventSubscriptionSupport {
  return {
    forms: SVELTE_EVENT_FORMS,
    inexpressible: [
      {
        reason:
          "a colon in an attribute position is Svelte's directive separator, so `onoverlay:close` " +
          'parses as a directive named `onoverlay` with a `close` modifier and is rejected at ' +
          'compile time — the shape cannot be written down, as distinct from registering nothing',
        shape: 'overlay:close',
      },
    ],
    async mount(
      container: HTMLElement,
      options: EventProbeMountOptions
    ): Promise<EventProbeHandle> {
      const record = createProbeRecord();
      const listener = listenerFor(record, options);
      let element: HTMLElement | null = null;

      // Only the form under test is wired; the other attributes get a listener that records
      // nothing. They still register, which is harmless here because Svelte's measurable shapes
      // resolve to distinct event names; a shape colliding with one of them would need the same
      // one-form isolation the other hosts get by construction.
      const noop = (): void => {};
      const binding = options.form.binding;
      const instance = mount(SvelteEventProbe, {
        props: {
          onCountChangeFlat: binding === 'oncountchange' ? listener : noop,
          onCountChangeKebab: binding === 'oncount-change' ? listener : noop,
          onCountChangePascal: binding === 'onCountChange' ? listener : noop,
          // The real `OverlayElement`'s own `overlay-close`, not one of the four synthetic name
          // shapes; see `SvelteEventProbe.svelte`'s header for why this needs its own literal
          // attribute.
          onOverlayClose: binding === 'onoverlay-close' ? listener : noop,
          setElement: (node: HTMLElement | null) => {
            element = node;
          },
          tag: options.tag,
        },
        target: container,
      });
      await tick();

      return {
        element: () => element,
        received: readerFor(record),
        unmount: async () => {
          await unmount(instance);
        },
      };
    },
  };
}
