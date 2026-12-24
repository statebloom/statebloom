// The Vue 3 host.
//
// A render-function component (`setup` returning `() => h(...)`), not a Single-File Component: `h`
// needs no compiler, so this host adds no build-time machinery to the matrix, and the
// property-vs-attribute decision stays visible in the source instead of being made by a template
// compiler. Vue is also the one host among React, Vue and Svelte with a declarative way to force
// the DOM property channel: the `.` prop modifier, which `patchProp` honours from `h()` exactly as
// it does from a compiled template.
import {
  createApp,
  defineComponent,
  h,
  nextTick,
  ref,
  shallowRef,
  version as vueVersion,
} from 'vue';
import type { App, VNode } from 'vue';
import { asHtmlElement } from '../spec/as-html-element.js';
import { mountVueComponent } from '../components/hosts/vue.js';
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

interface VueProbe {
  authorChild: HTMLElement | null;
  authorChildClicks: number;
  boundCount: number;
  element: HTMLElement | null;
  emissions: number[];
  renderCount: number;
}

export function createVueAdapter(): HostAdapter {
  return {
    eventSubscription: createVueEventProbe(),
    // Measured, not reasoned; see the note on `HostAdapter.maxHostRendersPerClick`. Vue coalesces
    // the callback's ref write into one render on the next tick.
    maxHostRendersPerClick: 1,
    // Two: the internal-state write evaluates the template once, the write-back once more.
    maxTemplateRunsPerClick: 2,
    async mount(container: HTMLElement, options: HostMountOptions): Promise<HostHandle> {
      const probe: VueProbe = {
        authorChild: null,
        authorChildClicks: 0,
        boundCount: 0,
        element: null,
        emissions: [],
        renderCount: 0,
      };

      const inputs = shallowRef<HostInputs>(options.initial);
      const count = ref(0);
      const tick = ref(0);

      // A stable identity, created once outside the render function, for the same reason as the React
      // host's `useCallback`: a fresh closure per render would make every host render an element
      // update too, and scenario 10's bounded-update assertion exists to catch exactly that.
      const onCountChange = (value: number): void => {
        probe.emissions.push(value);
        probe.boundCount = value;
        count.value = value;
      };

      const component = defineComponent({
        setup() {
          return (): VNode | null => {
            probe.renderCount += 1;
            // Read, so this render function re-runs when the specification forces a bare rerender.
            void tick.value;

            if (!inputs.value.present) {
              probe.element = null;
              probe.authorChild = null;
              return null;
            }

            return h(
              options.tag,
              {
                // `.`-prefixed: `patchProp` writes these straight to the DOM property, whether or
                // not the tag is defined yet. Without the prefix Vue asks `key in el`, which is
                // false before upgrade, and `onCountChange` would additionally be intercepted as
                // `addEventListener('count-change')` even after upgrade. See `property-channel.ts`.
                '.config': inputs.value.config,
                '.count': count.value,
                '.onCountChange': onCountChange,
                key: inputs.value.instanceKey,
                label: inputs.value.label,
                ref: (node: unknown) => {
                  probe.element = asHtmlElement(node);
                  if (probe.element !== null) {
                    assignHostOwnedProperties(probe.element, options.tag, {
                      config: inputs.value.config,
                      count: count.value,
                      onCountChange,
                    });
                  }
                },
              },
              [
                h(
                  'button',
                  {
                    'data-testid': 'author-child',
                    key: 'author-child',
                    onClick: () => {
                      probe.authorChildClicks += 1;
                    },
                    ref: (node: unknown) => {
                      probe.authorChild = asHtmlElement(node);
                    },
                    type: 'button',
                  },
                  'Edit'
                ),
              ]
            );
          };
        },
      });

      const app: App = createApp(component);
      app.mount(container);
      await nextTick();

      const drive = async (mutate: () => Promise<void> | void): Promise<void> => {
        await mutate();
        await nextTick();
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
            tick.value += 1;
          }),
        unmount: () => drive(() => app.unmount()),
        update: (patch) =>
          drive(() => {
            inputs.value = { ...inputs.value, ...patch };
          }),
        writeBack: (value) =>
          drive(() => {
            probe.boundCount = value;
            count.value = value;
          }),
      };
    },
    mountComponent: mountVueComponent,
    name: 'vue',
    propertyChannel:
      "`h()`/template `.` prop modifier — `'.config'`, `'.onCountChange'` — which forces `patchProp`'s DOM-property path before and after upgrade alike",
    version: vueVersion,
  };
}

// ---------------------------------------------------------------------------------------------
// Vue's declarative custom-event subscription.
//
// Vue has two declarative listener forms, and they derive different names from the same string:
//
//   `onCountChange`     -> `hyphenate(name.slice(2))`  -> 'count-change'
//   `on:count-change`   -> `name.slice(3)`, verbatim   -> 'count-change'
//
// The second is `parseName`'s `name[2] === ':'` branch. It is measured here because it is the only
// candidate for a name Vue's hyphenation would otherwise mangle (a namespaced `overlay:close` or a
// PascalCase `CountChange`).
//
// A third string is included because it should not register: Vue's `isOn` requires a
// non-lowercase third character, so `oncount-change` is expected to be set as an attribute. A form
// whose measured `reaches` is `null` is a result, not a gap.
// ---------------------------------------------------------------------------------------------

// Measured against Vue 3.5.41 (happy-dom leg). Two rules:
//   `onXxx`  -> `hyphenate(name.slice(2))`   — lowercased and hyphen-separated
//   `on:xxx` -> `name.slice(3)`, verbatim    — `parseName`'s `name[2] === ':'` branch
// `oncount-change` reaches nothing because Vue's `isOn` requires a non-lowercase third character;
// the string is not recognised as a listener at all and is set as a plain attribute instead, so the
// element ends up carrying `oncount-change="(event) => {...}"`, the handler's own source text, in
// the DOM. No warning is emitted. That is the worst outcome of the four hosts: it neither works nor
// says so, and it leaks the function body into markup.
export const VUE_EVENT_FORMS: readonly EventSubscriptionForm[] = [
  { authoredAs: '@count-change="fn"', binding: 'onCountChange', reaches: 'count-change' },
  {
    authoredAs: 'oncount-change="fn" (plain attribute spelling)',
    binding: 'oncount-change',
    reaches: null,
  },
  { authoredAs: 'h(): "on:count-change"', binding: 'on:count-change', reaches: 'count-change' },
  { authoredAs: 'h(): "on:CountChange"', binding: 'on:CountChange', reaches: 'CountChange' },
  { authoredAs: 'h(): "on:overlay:close"', binding: 'on:overlay:close', reaches: 'overlay:close' },
  { authoredAs: '@countchange="fn"', binding: 'onCountchange', reaches: 'countchange' },
];

export function createVueEventProbe(): EventSubscriptionSupport {
  return {
    forms: VUE_EVENT_FORMS,
    inexpressible: [],
    async mount(
      container: HTMLElement,
      options: EventProbeMountOptions
    ): Promise<EventProbeHandle> {
      const record = createProbeRecord();
      let element: HTMLElement | null = null;

      const listener = listenerFor(record, options);
      const component = defineComponent({
        setup() {
          return (): VNode =>
            h(options.tag, {
              [options.form.binding]: listener,
              ref: (node: unknown) => {
                element = asHtmlElement(node);
              },
            });
        },
      });

      const app: App = createApp(component);
      app.mount(container);
      await nextTick();

      return {
        element: () => element,
        received: readerFor(record),
        unmount: async () => {
          app.unmount();
          await nextTick();
        },
      };
    },
  };
}
