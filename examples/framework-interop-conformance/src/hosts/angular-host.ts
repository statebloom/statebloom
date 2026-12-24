// The Angular host, JIT only.
//
// JIT, with its limit stated: Angular's AOT compiler (`@angular/compiler-cli`) requires a
// TypeScript version this repository does not use, so this host compiles its templates at run time
// through `@angular/compiler`, the same template compiler invoked in the page rather than at build
// time. The template is a real Angular template string (control flow, property and event bindings,
// template references), which is also what lets the tag be a value: scenario 3 needs a tag that is
// still undefined at mount. Not exercised here: AOT's template type-checker, which may report some
// of what JIT reports at run time (below) at build time instead.
//
// No decorator syntax: `Component(...)(class …)` and `ViewChild(...)(prototype, key)` are the same
// decorator functions called by hand, so this file needs no compiler flag. Signal inputs/queries
// (`input()`, `viewChild()`) are not used: JIT only sees them through the CLI's build-time transform.
//
// Measured against Angular 22.2.2 in happy-dom (zoneless):
//
//  1. `CUSTOM_ELEMENTS_SCHEMA` is an adopter obligation. Without it, a template naming a tag that
//     is not yet defined logs NG0304 ("not a known element") and NG0303 for every property binding
//     on it, in dev mode, at run time; for an already-defined tag JIT stays quiet, because the
//     runtime check introspects the live registry. AOT has no live registry to consult and is
//     expected to reject the template at build time (not measured here; see the JIT note above).
//     With the schema, `[label]`, `[config]` and `[count]` are DOM property writes, by reference,
//     and before the tag is defined too, so a rich object becomes the own data property
//     `defineView`'s pre-upgrade replay consumes.
//  2. The callback cannot be bound declaratively at all, and Angular says so. `[onCountChange]="fn"`
//     fails with NG0306 ("Binding to event property 'onCountChange' is disallowed for security
//     reasons, please use (CountChange)=...") and the property is never written. That is the loud
//     outcome, but the fix the message proposes, `(CountChange)`, subscribes to an event the
//     element never emits and loses the callback silently (the same `CountChange` React and Svelte
//     derive). The working channel is a template reference: `#element` plus a view query, assigning
//     `element.onCountChange` after render, as below.
import '@angular/compiler';
import {
  afterEveryRender,
  type ApplicationRef,
  Component,
  type ComponentRef,
  CUSTOM_ELEMENTS_SCHEMA,
  effect,
  type ElementRef,
  provideZonelessChangeDetection,
  signal,
  VERSION,
  ViewChild,
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import { mountAngularComponent } from '../components/hosts/angular.js';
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

interface AngularController {
  forceRerender(): void;
  setCount(value: number): void;
  setInputs(patch: Partial<HostInputs>): void;
}

interface AngularProbe {
  authorChild: HTMLElement | null;
  authorChildClicks: number;
  boundCount: number;
  controller: AngularController | null;
  element: HTMLElement | null;
  emissions: number[];
  renderCount: number;
}

/** One zoneless application for the whole run; every mount bootstraps its own root component into
 * it. Created on first use so merely importing the roster starts nothing. */
let application: Promise<ApplicationRef> | null = null;

function angularApplication(): Promise<ApplicationRef> {
  application ??= createApplication({ providers: [provideZonelessChangeDetection()] });
  return application;
}

/** A unique selector per compiled component. Every mount compiles a new component class from the
 * same template; identical metadata would trip Angular's NG0912 component-ID collision warning, and
 * scenario 9 asserts a clean console. */
let componentSerial = 0;

export async function bootstrapInto<C>(
  container: HTMLElement,
  component: new () => C
): Promise<{ app: ApplicationRef; ref: ComponentRef<C> }> {
  const app = await angularApplication();
  const hostElement = document.createElement('div');
  container.append(hostElement);
  const ref = app.bootstrap(component, hostElement);
  app.tick();
  return { app, ref };
}

export function createAngularAdapter(): HostAdapter {
  return {
    eventSubscription: createAngularEventProbe(),
    // Measured, not reasoned; see the note on `HostAdapter.maxHostRendersPerClick`. The callback's
    // `count.set` re-runs the host-state effect once, in the change detection that follows.
    maxHostRendersPerClick: 1,
    // Two: the element's internal-state write evaluates the template once, the `[count]` write-back
    // once more.
    maxTemplateRunsPerClick: 2,
    async mount(container: HTMLElement, options: HostMountOptions): Promise<HostHandle> {
      const probe: AngularProbe = {
        authorChild: null,
        authorChildClicks: 0,
        boundCount: 0,
        controller: null,
        element: null,
        emissions: [],
        renderCount: 0,
      };

      // `@if` is the conditional (scenario 7). Angular has no keyed block, so a one-item `@for` is the
      // identity key (scenario 8): a changed key is a new item, so the element is re-created. The
      // item is an object tracked by a field, not the bare key tracked by identity: the identity
      // form makes Angular's dev build warn NG0956 ("track by identity caused re-creation of the
      // entire collection") on exactly the replacement scenario 8 asks for.
      const template = `
        @if (inputs().present) {
          @for (item of [{ key: inputs().instanceKey }]; track item.key) {
            <${options.tag}
              #element
              [label]="inputs().label"
              [config]="inputs().config"
              [count]="count()"
            ><button type="button" data-testid="author-child" #authorChild
              (click)="onAuthorChildClick()">Edit</button></${options.tag}>
          }
        }
      `;

      class AngularInteropHost {
        authorChild: ElementRef<HTMLElement> | undefined;
        readonly count = signal(0);
        element: ElementRef<HTMLElement> | undefined;
        readonly inputs = signal<HostInputs>(options.initial);
        // A stable identity, created once per component: the requirement the React host meets with
        // `useCallback`.
        readonly onCountChange = (value: number): void => {
          probe.emissions.push(value);
          probe.boundCount = value;
          this.count.set(value);
        };
        readonly tick = signal(0);

        constructor() {
          probe.controller = {
            forceRerender: () => this.tick.update((current) => current + 1),
            setCount: (value: number) => {
              probe.boundCount = value;
              this.count.set(value);
            },
            setInputs: (patch: Partial<HostInputs>) =>
              this.inputs.update((current) => ({ ...current, ...patch })),
          };
          // The host-render analogue, as in the Svelte and Solid hosts: an effect over exactly the
          // host-owned state the element depends on.
          effect(() => {
            void this.inputs();
            void this.count();
            void this.tick();
            probe.renderCount += 1;
          });
          // The callback channel (module header, point 2): the element reference, after every
          // render, so a re-created element (scenarios 7 and 8) is wired too. Assigning the same
          // function again is a no-op for `defineView`'s `Object.is`-deduped property signal.
          //
          // `afterEveryRender`, not `ngAfterViewChecked`: a signal-driven update refreshes only this
          // component's view (zoneless targeted change detection), and a component's view-checked
          // hooks are run by its parent's refresh, which never happens here. `ngAfterViewChecked`
          // would fire once, at bootstrap, and the reference would go stale on the first `@if`
          // removal.
          afterEveryRender(() => {
            const element = this.element?.nativeElement ?? null;
            probe.element = element;
            probe.authorChild = this.authorChild?.nativeElement ?? null;
            if (element !== null) Reflect.set(element, 'onCountChange', this.onCountChange);
          });
        }

        onAuthorChildClick(): void {
          probe.authorChildClicks += 1;
        }
      }
      ViewChild('element')(AngularInteropHost.prototype, 'element');
      ViewChild('authorChild')(AngularInteropHost.prototype, 'authorChild');
      componentSerial += 1;
      const component = Component({
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        selector: `sb-angular-interop-host-${componentSerial}`,
        template,
      })(AngularInteropHost);

      const { app, ref } = await bootstrapInto(container, component);

      const drive = async (mutate: () => Promise<void> | void): Promise<void> => {
        await mutate();
        app.tick();
        await Promise.resolve();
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
          ref.destroy();
          await Promise.resolve();
        },
        update: (patch) => drive(() => probe.controller?.setInputs(patch)),
        writeBack: (value) => drive(() => probe.controller?.setCount(value)),
      };
    },
    mountComponent: mountAngularComponent,
    name: 'angular',
    propertyChannel:
      '`[prop]` property binding under `CUSTOM_ELEMENTS_SCHEMA` (a DOM property write, before and after definition); the `on*`-named callback is rejected as a binding (NG0306), so a `#ref` + view query assigns it',
    version: VERSION.full,
  };
}

// ---------------------------------------------------------------------------------------------
// Angular's declarative custom-event subscription.
//
// `(name)` subscribes to `name` verbatim: case preserved, hyphens allowed. A colon is Angular's
// global-target separator (`(window:resize)`), so `(overlay:close)` is rejected by the template
// compiler ("Unexpected global target 'overlay'"); it cannot be written, as distinct from
// registering nothing. Measured against Angular 22.2.2 (happy-dom leg, JIT).
// ---------------------------------------------------------------------------------------------

export const ANGULAR_EVENT_FORMS: readonly EventSubscriptionForm[] = [
  { authoredAs: '(count-change)="fn($event)"', binding: '(count-change)', reaches: 'count-change' },
  { authoredAs: '(CountChange)="fn($event)"', binding: '(CountChange)', reaches: 'CountChange' },
  { authoredAs: '(countchange)="fn($event)"', binding: '(countchange)', reaches: 'countchange' },
];

export function createAngularEventProbe(): EventSubscriptionSupport {
  return {
    forms: ANGULAR_EVENT_FORMS,
    inexpressible: [
      {
        reason:
          "a colon in an event binding is Angular's global-target separator, so `(overlay:close)` " +
          'is rejected by the template compiler ("Unexpected global target \'overlay\'") — the shape ' +
          'cannot be written down, as distinct from registering nothing',
        shape: 'overlay:close',
      },
    ],
    async mount(
      container: HTMLElement,
      options: EventProbeMountOptions
    ): Promise<EventProbeHandle> {
      const record = createProbeRecord();

      class AngularEventProbe {
        element: ElementRef<HTMLElement> | undefined;
        readonly onEvent = listenerFor(record, options);
      }
      ViewChild('element')(AngularEventProbe.prototype, 'element');
      componentSerial += 1;
      const component = Component({
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        selector: `sb-angular-event-probe-${componentSerial}`,
        template: `<${options.tag} #element ${options.form.binding}="onEvent($event)"></${options.tag}>`,
      })(AngularEventProbe);

      const { ref } = await bootstrapInto(container, component);

      return {
        element: () => ref.instance.element?.nativeElement ?? null,
        received: readerFor(record),
        unmount: async () => {
          ref.destroy();
          await Promise.resolve();
        },
      };
    },
  };
}
