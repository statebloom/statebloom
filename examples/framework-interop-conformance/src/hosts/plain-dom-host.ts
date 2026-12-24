// The plain-DOM control host.
//
// A control, not a framework: it does by hand what the framework hosts do for you: keep
// its own state, re-run a render function, write the element's inputs through the documented
// channels, drop the element when a condition goes false, and replace the instance when its
// identity key changes. Its value is that every scenario has a reading with no framework in the
// picture at all, so a failure elsewhere in the matrix is attributable to the host rather than to
// the fixture or to `defineView`.
import { mountPlainDomComponent } from '../components/hosts/plain-dom.js';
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

export function createPlainDomAdapter(): HostAdapter {
  return {
    eventSubscription: createPlainDomEventProbe(),
    // Measured, not reasoned; see the note on `HostAdapter.maxTemplateRunsPerClick`. One render
    // call per state change: this host has no scheduler to batch anything, so a click (which writes
    // host state once, through the callback) produces exactly one.
    maxHostRendersPerClick: 1,
    // One, not two. This host's write-back runs inside the click's own synchronous stack (the
    // callback calls `render()` before the click handler returns), so the internal-state write and
    // the `count` write coalesce into a single template evaluation. The React, Vue, Svelte and
    // Angular hosts measure 2 because their schedulers push the write-back into a later flush.
    maxTemplateRunsPerClick: 1,
    mount(container, options) {
      return Promise.resolve(mountPlainDom(container, options));
    },
    mountComponent: mountPlainDomComponent,
    name: 'plain-dom',
    propertyChannel: 'direct assignment — `el.config = value`',
    version: 'n/a (no framework)',
  };
}

function mountPlainDom(container: HTMLElement, options: HostMountOptions): HostHandle {
  let inputs: HostInputs = options.initial;
  let boundCount = 0;
  let hostRenderCount = 0;
  let authorChildClicks = 0;
  const emissions: number[] = [];

  let element: HTMLElement | null = null;
  let authorChild: HTMLElement | null = null;
  let renderedKey: string | null = null;

  const onCountChange = (value: number): void => {
    emissions.push(value);
    boundCount = value;
    render();
  };

  function createInstance(): HTMLElement {
    const el = document.createElement(options.tag);

    // The consumer-authored child, written before the element is connected: the same ordering every
    // framework host produces, and the ordering profile 2's one-time capture is specified against.
    const child = document.createElement('button');
    child.type = 'button';
    child.dataset['testid'] = 'author-child';
    child.textContent = 'Edit';
    child.addEventListener('click', () => {
      authorChildClicks += 1;
    });
    el.append(child);
    authorChild = child;

    return el;
  }

  function writeInputs(el: HTMLElement): void {
    // The attribute channel (scenario 1): a string, on purpose.
    el.setAttribute('label', inputs.label);
    // The property channel (scenario 2): never serialised, never reflected.
    Object.assign(el, { config: inputs.config, count: boundCount, onCountChange });
  }

  function render(): void {
    hostRenderCount += 1;

    if (!inputs.present) {
      element?.remove();
      element = null;
      authorChild = null;
      renderedKey = null;
      return;
    }

    if (element === null || renderedKey !== inputs.instanceKey) {
      // A changed identity key replaces the instance (scenario 8), the same thing React's `key`,
      // Vue's `:key` and Svelte's keyed each block do.
      element?.remove();
      element = createInstance();
      renderedKey = inputs.instanceKey;
      writeInputs(element);
      container.append(element);
      return;
    }

    writeInputs(element);
  }

  render();

  return {
    authorChild: () => authorChild,
    authorChildClicks: () => authorChildClicks,
    boundCount: () => boundCount,
    element: () => element,
    emissions: () => emissions,
    hostRenderCount: () => hostRenderCount,
    async interact(action) {
      await action();
    },
    rerender() {
      render();
      return Promise.resolve();
    },
    unmount() {
      element?.remove();
      element = null;
      return Promise.resolve();
    },
    update(patch) {
      inputs = { ...inputs, ...patch };
      render();
      return Promise.resolve();
    },
    writeBack(value) {
      boundCount = value;
      render();
      return Promise.resolve();
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The plain-DOM control for the name-shape matrix.
//
// `addEventListener(name)` subscribes to exactly the name given, with no derivation of any kind, so
// every form here reaches itself. That is the point: this row is what a name shape looks like when
// no framework is deriving anything, and a failure in it means the fixture or `emit` is at fault
// rather than any host, the same role this file plays for the data-input cases.
//
// Note what it is not: `addEventListener` is the escape hatch, not a declarative binding. The
// control proves the four names are dispatchable; it says nothing about adopter ergonomics.
// ---------------------------------------------------------------------------------------------

export const PLAIN_DOM_EVENT_FORMS: readonly EventSubscriptionForm[] = [
  {
    authoredAs: "el.addEventListener('count-change', fn)",
    binding: 'count-change',
    reaches: 'count-change',
  },
  {
    authoredAs: "el.addEventListener('CountChange', fn)",
    binding: 'CountChange',
    reaches: 'CountChange',
  },
  {
    authoredAs: "el.addEventListener('overlay:close', fn)",
    binding: 'overlay:close',
    reaches: 'overlay:close',
  },
  {
    authoredAs: "el.addEventListener('countchange', fn)",
    binding: 'countchange',
    reaches: 'countchange',
  },
];

export function createPlainDomEventProbe(): EventSubscriptionSupport {
  return {
    forms: PLAIN_DOM_EVENT_FORMS,
    inexpressible: [],
    mount(container: HTMLElement, options: EventProbeMountOptions): Promise<EventProbeHandle> {
      const record = createProbeRecord();
      const element = document.createElement(options.tag);
      element.addEventListener(options.form.binding, listenerFor(record, options));
      container.append(element);

      return Promise.resolve({
        element: () => element,
        received: readerFor(record),
        unmount: () => {
          element.remove();
          return Promise.resolve();
        },
      });
    },
  };
}
