// The React 19 host.
//
// Written with `createElement` rather than a literal `<sb-interop-fixture>` JSX tag because a JSX
// intrinsic tag must be a compile-time string literal, so writing it literally would let it drift
// from the tag constant the element is registered under, and this matrix parameterises the tag
// anyway (scenario 3 needs a tag that is still undefined at mount).
//
// `act` is React's own test driver, not a vitest import: this file also runs inside a real browser
// page (`scripts/check-framework-interop-conformance.mjs`), where no test runner exists. It is what
// makes "React has finished rerendering" a fact the specification can await, and it is why the
// specification drives every interaction through `HostHandle.interact`, since React reports a state
// update made outside `act` as a console error that scenario 9 would otherwise attribute to
// StateBloom.
import { act, createElement, useCallback, useState, version as reactVersion } from 'react';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { mountReactComponent } from '../components/hosts/react.js';
import { createProbeRecord, listenerFor, readerFor } from './event-probe.js';
import { assignHostOwnedProperties } from './property-channel.js';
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

interface ReactController {
  forceRerender(): void;
  setCount(value: number): void;
  setInputs(patch: Partial<HostInputs>): void;
}

interface ReactProbe {
  authorChild: HTMLElement | null;
  authorChildClicks: number;
  boundCount: number;
  controller: ReactController | null;
  element: HTMLElement | null;
  emissions: number[];
  renderCount: number;
}

export function createReactAdapter(): HostAdapter {
  return {
    eventSubscription: createReactEventProbe(),
    // Measured, not reasoned; see the note on `HostAdapter.maxHostRendersPerClick`. React batches
    // the callback's `setCount` into one render pass, so a click costs exactly one host render.
    maxHostRendersPerClick: 1,
    // Two: the element's internal-state write evaluates the template once, and the write-back
    // arriving in React's next flush evaluates it again.
    maxTemplateRunsPerClick: 2,
    async mount(container: HTMLElement, options: HostMountOptions): Promise<HostHandle> {
      const probe: ReactProbe = {
        authorChild: null,
        authorChildClicks: 0,
        boundCount: 0,
        controller: null,
        element: null,
        emissions: [],
        renderCount: 0,
      };

      // The component is defined inside `mount`, closing over `probe`/`options` rather than
      // receiving them as props. React's `react-hooks-js(immutability)` rule (the compiler's, and
      // correct) forbids mutating props, and this host's job is to record what React did, which is
      // a write. A per-mount component type costs nothing here, since every mount already creates
      // its own root.
      function ReactInteropHost(): ReactElement | null {
        const [inputs, setInputs] = useState<HostInputs>(options.initial);
        const [count, setCount] = useState(0);
        const [, setTick] = useState(0);

        probe.renderCount += 1;

        // A stable callback identity, via an empty dependency list plus a functional state update.
        // An inline arrow would hand the element a new `onCountChange` reference on every host
        // render, so every host render would also be an element update, which is the shape
        // scenario 10's bounded-update assertion catches. The matrix documents it as adopter
        // guidance.
        const onCountChange = useCallback((value: number) => {
          probe.emissions.push(value);
          probe.boundCount = value;
          setCount(value);
        }, []);

        probe.controller = {
          forceRerender: () => setTick((tick) => tick + 1),
          setCount: (value: number) => {
            probe.boundCount = value;
            setCount(value);
          },
          setInputs: (patch: Partial<HostInputs>) =>
            setInputs((current) => ({ ...current, ...patch })),
        };

        if (!inputs.present) {
          probe.element = null;
          probe.authorChild = null;
          return null;
        }

        return createElement(
          options.tag,
          {
            config: inputs.config,
            count,
            // React 19 writes a custom element's prop as a DOM property once the name exists on the
            // upgraded instance, so `label`, `config` and `count` travel declaratively.
            // `onCountChange` cannot (React turns any `on*` prop into
            // `addEventListener('CountChange')`), so the ref below is the only channel that
            // delivers it, and it doubles as the pre-definition path (scenario 3). See
            // `property-channel.ts` for the measurements behind both statements.
            key: inputs.instanceKey,
            label: inputs.label,
            ref: (node: HTMLElement | null) => {
              probe.element = node;
              if (node !== null) {
                assignHostOwnedProperties(node, options.tag, {
                  config: inputs.config,
                  count,
                  onCountChange,
                });
              }
            },
          },
          createElement(
            'button',
            {
              'data-testid': 'author-child',
              key: 'author-child',
              onClick: () => {
                probe.authorChildClicks += 1;
              },
              ref: (node: HTMLElement | null) => {
                probe.authorChild = node;
              },
              type: 'button',
            },
            'Edit'
          )
        );
      }

      const root: Root = createRoot(container);
      await act(async () => {
        root.render(createElement(ReactInteropHost));
      });

      // `mutate` may be async: the real-Enter accessibility case awaits a keypress driven from
      // outside the page, and the resulting state update has to land inside this `act` or React
      // reports it as a console error.
      const drive = async (mutate: () => Promise<void> | void): Promise<void> => {
        await act(async () => {
          await mutate();
        });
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
        unmount: () => drive(() => root.unmount()),
        update: (patch) => drive(() => probe.controller?.setInputs(patch)),
        writeBack: (value) => drive(() => probe.controller?.setCount(value)),
      };
    },
    mountComponent: mountReactComponent,
    name: 'react',
    propertyChannel:
      'JSX/`createElement` prop — React 19 writes it as a DOM property once the name exists on the upgraded instance; a `ref` callback covers the `on*`-named callback prop and the pre-definition case',
    version: reactVersion,
  };
}

// ---------------------------------------------------------------------------------------------
// React's declarative custom-event subscription.
//
// `createElement(tag, { 'oncount-change': fn })`, which is what `<sb-tag oncount-change={fn} />`
// compiles to. No `ref` is used to subscribe: the question is what an adopter can reach
// declaratively, and the element reference is the escape hatch this matrix already documents. The
// ref below only captures the node so the specification can emit on it.
// ---------------------------------------------------------------------------------------------

// Measured against React 19.2.7 (happy-dom leg), not reasoned from React's source. The rule the
// four rows establish: React takes any prop whose name begins `on`, strips exactly those two
// characters, and `addEventListener`s the verbatim remainder: case preserved, no
// uppercase-third-character requirement, and no restriction on hyphens or colons. That is why all
// four declared shapes are reachable from React, including the namespaced one.
export const REACT_EVENT_FORMS: readonly EventSubscriptionForm[] = [
  { authoredAs: 'oncount-change={fn}', binding: 'oncount-change', reaches: 'count-change' },
  { authoredAs: 'onCountChange={fn}', binding: 'onCountChange', reaches: 'CountChange' },
  { authoredAs: 'oncountchange={fn}', binding: 'oncountchange', reaches: 'countchange' },
  { authoredAs: 'onoverlay:close={fn}', binding: 'onoverlay:close', reaches: 'overlay:close' },
];

export function createReactEventProbe(): EventSubscriptionSupport {
  return {
    forms: REACT_EVENT_FORMS,
    inexpressible: [],
    async mount(
      container: HTMLElement,
      options: EventProbeMountOptions
    ): Promise<EventProbeHandle> {
      const record = createProbeRecord();
      let element: HTMLElement | null = null;

      const root: Root = createRoot(container);
      await act(async () => {
        root.render(
          createElement(options.tag, {
            [options.form.binding]: listenerFor(record, options),
            ref: (node: HTMLElement | null) => {
              element = node;
            },
          })
        );
      });

      return {
        element: () => element,
        received: readerFor(record),
        unmount: async () => {
          await act(async () => {
            root.unmount();
          });
        },
      };
    },
  };
}
