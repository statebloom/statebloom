// The Preact host.
//
// Written with `h()` rather than JSX for the reason the React host uses `createElement`: the tag is
// a parameter, and this package compiles no JSX. Preact's `act` (`preact/test-utils`) plays the part
// React's does: it flushes the debounced render queue and effects before the specification reads.
//
// Preact applies a prop to a custom element as a DOM property when the name is `in` the element and
// as an attribute otherwise, so before the tag is defined a rich object would be stringified; the
// host therefore shares React's `assignHostOwnedProperties` ref path, which also delivers the
// `on*`-named callback that Preact, like React, turns into an event registration.
import { h, render } from 'preact';
import type { ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { useCallback, useState } from 'preact/hooks';
import preactPackage from 'preact/package.json';
import { mountPreactComponent } from '../components/hosts/preact.js';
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

interface PreactController {
  forceRerender(): void;
  setCount(value: number): void;
  setInputs(patch: Partial<HostInputs>): void;
}

interface PreactProbe {
  authorChild: HTMLElement | null;
  authorChildClicks: number;
  boundCount: number;
  controller: PreactController | null;
  element: HTMLElement | null;
  emissions: number[];
  renderCount: number;
}

export function createPreactAdapter(): HostAdapter {
  return {
    eventSubscription: createPreactEventProbe(),
    // Measured, not reasoned; see the note on `HostAdapter.maxHostRendersPerClick`. Two template
    // evaluations: the click's own state write, then the host-state write-back, as in the React host.
    maxHostRendersPerClick: 1,
    maxTemplateRunsPerClick: 2,
    async mount(container: HTMLElement, mountOptions: HostMountOptions): Promise<HostHandle> {
      const probe: PreactProbe = {
        authorChild: null,
        authorChildClicks: 0,
        boundCount: 0,
        controller: null,
        element: null,
        emissions: [],
        renderCount: 0,
      };

      function PreactInteropHost(): ComponentChild {
        const [inputs, setInputs] = useState<HostInputs>(mountOptions.initial);
        const [count, setCount] = useState(0);
        const [, setTick] = useState(0);

        probe.renderCount += 1;

        // Stable identity, as in the React host: a fresh callback per render would make every host
        // render an element update.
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

        return h(
          mountOptions.tag,
          {
            config: inputs.config,
            count,
            key: inputs.instanceKey,
            label: inputs.label,
            ref: (node: HTMLElement | null) => {
              probe.element = node;
              if (node !== null) {
                assignHostOwnedProperties(node, mountOptions.tag, {
                  config: inputs.config,
                  count,
                  onCountChange,
                });
              }
            },
          },
          h(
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

      await act(() => {
        render(h(PreactInteropHost, {}), container);
      });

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
        unmount: () =>
          drive(() => {
            render(null, container);
          }),
        update: (patch) => drive(() => probe.controller?.setInputs(patch)),
        writeBack: (value) => drive(() => probe.controller?.setCount(value)),
      };
    },
    mountComponent: mountPreactComponent,
    name: 'preact',
    propertyChannel:
      '`h()`/JSX prop — Preact writes a prop as a DOM property when the name exists on the upgraded instance and as an attribute otherwise; a `ref` callback covers the `on*`-named callback prop and the pre-definition case',
    version: preactPackage.version,
  };
}

// Preact's declarative custom-event subscription, measured against preact 11.2.0 (happy-dom leg).
// An `on*` prop is an event registration: the remainder is registered verbatim (`oncount-change`,
// `oncountchange`, `onoverlay:close`), except that a camel-cased name is lowercased, so
// `onCountChange` registers `countchange` (Solid's derivation, not React's `CountChange`).
// `event-name-shapes-3647` asserts every value.
export const PREACT_EVENT_FORMS: readonly EventSubscriptionForm[] = [
  { authoredAs: 'oncount-change={fn}', binding: 'oncount-change', reaches: 'count-change' },
  { authoredAs: 'onCountChange={fn}', binding: 'onCountChange', reaches: 'countchange' },
  { authoredAs: 'oncountchange={fn}', binding: 'oncountchange', reaches: 'countchange' },
  { authoredAs: 'onoverlay:close={fn}', binding: 'onoverlay:close', reaches: 'overlay:close' },
];

export function createPreactEventProbe(): EventSubscriptionSupport {
  return {
    forms: PREACT_EVENT_FORMS,
    inexpressible: [],
    async mount(
      container: HTMLElement,
      probeOptions: EventProbeMountOptions
    ): Promise<EventProbeHandle> {
      const record = createProbeRecord();
      let element: HTMLElement | null = null;
      const child: ComponentChild = h(probeOptions.tag, {
        [probeOptions.form.binding]: listenerFor(record, probeOptions),
        ref: (node: HTMLElement | null) => {
          element = node;
        },
      });

      await act(() => {
        render(child, container);
      });

      return {
        element: () => element,
        received: readerFor(record),
        unmount: async () => {
          await act(() => {
            render(null, container);
          });
        },
      };
    },
  };
}
