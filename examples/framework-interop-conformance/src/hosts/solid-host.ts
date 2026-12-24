// The Solid host.
//
// Written with `solid-js/h` (Solid's hyperscript, shipped inside `solid-js` itself) rather than
// JSX, for the reason the Vue host uses `h()` instead of an SFC: it needs no compiler, so the matrix
// gains no build-time machinery, and the property-vs-event decision stays visible in the source.
// `h` hands every prop to the same `dom-expressions` runtime (`assign`/`spread`) compiled JSX calls
// into, so the channel behaviour measured here is the runtime's. Not measured: what Solid's JSX
// compiler emits for a literal attribute; it is expected to call the same runtime, but this package
// does not compile Solid JSX, so the claim stops at `h`.
//
// Two Solid facts shape everything below, both measured against solid-js 1.9.17 in happy-dom:
//
//  1. A custom element's props are written as DOM properties (for any tag containing a hyphen,
//     `assign` does `node[name] = value`), and that holds before the tag is defined too, so Solid
//     plants the own data property `defineView`'s pre-upgrade replay consumes, where React, Vue and
//     Svelte fall back to the attribute channel and stringify a rich object.
//  2. An `on*`-named prop is never a property. `onCountChange` becomes
//     `addEventListener('countchange')`: lowercased, a third derivation alongside React/Svelte's
//     `CountChange` and Vue's `count-change`. Solid's declarative way out is the `prop:` namespace.
//     Under `h` it needs one more step: `h` treats any function-valued prop not named `on…`/`ref` as
//     a reactive accessor and calls it, so a callback has to be handed over as
//     `'prop:onCountChange': () => onCountChange`, or `h` invokes the callback itself.
//
// Solid never re-runs a component function, so there is no render function to count. As in the
// Svelte host, the host-render analogue is an effect over the host-owned state the element depends
// on (`inputs`, `count`, the forced-rerender tick): it re-runs exactly when that state changes, which
// is the quantity scenarios 4 and 10 bound.
import { createEffect, createSignal, Show } from 'solid-js';
import h from 'solid-js/h';
import { render } from 'solid-js/web';
// solid-js exports no `version`; the reported version is read from the installed manifest, as the
// Svelte host does.
import solidPackage from 'solid-js/package.json';
import { mountSolidComponent } from '../components/hosts/solid.js';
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

interface SolidController {
  forceRerender(): void;
  setCount(value: number): void;
  setInputs(patch: Partial<HostInputs>): void;
}

interface SolidProbe {
  authorChild: HTMLElement | null;
  authorChildClicks: number;
  boundCount: number;
  controller: SolidController | null;
  element: HTMLElement | null;
  emissions: number[];
  renderCount: number;
}

/** Solid propagates a signal write synchronously; one microtask lets anything queued behind it
 * (a deferred `ref`, a cleanup) land before the specification reads. */
async function settle(): Promise<void> {
  await Promise.resolve();
}

export function createSolidAdapter(): HostAdapter {
  return {
    eventSubscription: createSolidEventProbe(),
    // Measured, not reasoned; see the note on `HostAdapter.maxHostRendersPerClick`. The callback's
    // `setCount` re-runs the host-state effect once.
    maxHostRendersPerClick: 1,
    // One, measured: like the plain-DOM control and unlike the other frameworks. Solid propagates
    // the callback's `setCount` synchronously, inside the click's own stack, so the `count`
    // write-back lands before the element's render flush and coalesces with the internal-state write.
    maxTemplateRunsPerClick: 1,
    async mount(container: HTMLElement, options: HostMountOptions): Promise<HostHandle> {
      const probe: SolidProbe = {
        authorChild: null,
        authorChildClicks: 0,
        boundCount: 0,
        controller: null,
        element: null,
        emissions: [],
        renderCount: 0,
      };

      const dispose = render(() => {
        const [inputs, setInputs] = createSignal<HostInputs>(options.initial);
        const [count, setCount] = createSignal(0);
        const [tick, setTick] = createSignal(0);

        // A stable identity, created once: the requirement the React host meets with
        // `useCallback`. A fresh function per update would make every host update an element update.
        const onCountChange = (value: number): void => {
          probe.emissions.push(value);
          probe.boundCount = value;
          setCount(value);
        };

        probe.controller = {
          forceRerender: () => setTick((current) => current + 1),
          setCount: (value: number) => {
            probe.boundCount = value;
            setCount(value);
          },
          setInputs: (patch: Partial<HostInputs>) =>
            setInputs((current) => ({ ...current, ...patch })),
        };

        createEffect(() => {
          void inputs();
          void count();
          void tick();
          probe.renderCount += 1;
        });

        // `keyed` Show over "present ? instanceKey : nothing" is Solid's conditional and its identity
        // key in one: a changed key is a new value, so the element is replaced (scenario 8), and
        // `present: false` removes it (scenario 7). `h(...)` returns a thunk; it is invoked here,
        // inside the render root, so `render` receives the node itself.
        return h(Show, {
          children: () =>
            h(
              options.tag,
              {
                config: () => inputs().config,
                count: () => count(),
                label: () => inputs().label,
                // See the module header: `prop:` forces the property channel, and the extra arrow
                // keeps `h` from treating the callback itself as an accessor.
                'prop:onCountChange': () => onCountChange,
                ref: (node: HTMLElement) => {
                  probe.element = node;
                },
              },
              h(
                'button',
                {
                  'data-testid': 'author-child',
                  onClick: () => {
                    probe.authorChildClicks += 1;
                  },
                  ref: (node: HTMLElement) => {
                    probe.authorChild = node;
                  },
                  type: 'button',
                },
                'Edit'
              )
            ),
          fallback: () => {
            probe.element = null;
            probe.authorChild = null;
            return null;
          },
          keyed: true,
          when: () => (inputs().present ? inputs().instanceKey : undefined),
        })();
      }, container);
      await settle();

      const drive = async (mutate: () => Promise<void> | void): Promise<void> => {
        await mutate();
        await settle();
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
        unmount: () => drive(() => dispose()),
        update: (patch) => drive(() => probe.controller?.setInputs(patch)),
        writeBack: (value) => drive(() => probe.controller?.setCount(value)),
      };
    },
    mountComponent: mountSolidComponent,
    name: 'solid',
    propertyChannel:
      '`h()`/JSX prop — Solid writes any prop on a hyphenated tag as a DOM property, before and after definition; the `on*`-named callback needs the `prop:` namespace (`prop:onCountChange`), which under `h` takes an accessor, `() => fn`',
    version: solidPackage.version,
  };
}

// ---------------------------------------------------------------------------------------------
// Solid's declarative custom-event subscription.
//
// Solid has two listener namespaces, and they derive different names from the same string:
//   `onXxx`   -> `name.slice(2).toLowerCase()`  — lowercased, so `onCountChange` -> `countchange`
//   `on:xxx`  -> `name.slice(3)`, verbatim      — case and colons preserved
// Measured against solid-js 1.9.17 (happy-dom leg) through `h`, which shares compiled JSX's runtime.
// ---------------------------------------------------------------------------------------------

export const SOLID_EVENT_FORMS: readonly EventSubscriptionForm[] = [
  { authoredAs: 'onCountChange={fn}', binding: 'onCountChange', reaches: 'countchange' },
  { authoredAs: 'oncount-change={fn}', binding: 'oncount-change', reaches: 'count-change' },
  { authoredAs: 'on:count-change={fn}', binding: 'on:count-change', reaches: 'count-change' },
  { authoredAs: 'on:CountChange={fn}', binding: 'on:CountChange', reaches: 'CountChange' },
  { authoredAs: 'oncountchange={fn}', binding: 'oncountchange', reaches: 'countchange' },
  { authoredAs: 'on:overlay:close={fn}', binding: 'on:overlay:close', reaches: 'overlay:close' },
];

export function createSolidEventProbe(): EventSubscriptionSupport {
  return {
    forms: SOLID_EVENT_FORMS,
    inexpressible: [],
    async mount(
      container: HTMLElement,
      options: EventProbeMountOptions
    ): Promise<EventProbeHandle> {
      const record = createProbeRecord();
      let element: HTMLElement | null = null;

      const dispose = render(
        () =>
          h(options.tag, {
            [options.form.binding]: listenerFor(record, options),
            ref: (node: HTMLElement) => {
              element = node;
            },
          })(),
        container
      );
      await settle();

      return {
        element: () => element,
        received: readerFor(record),
        unmount: async () => {
          dispose();
          await settle();
        },
      };
    },
  };
}
