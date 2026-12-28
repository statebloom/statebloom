// The declared-event fixture: the element whose `events` declaration the name-shape matrix
// measures against.
//
// Separate from `interop-fixture.ts` on purpose. That fixture answers "does a host's rerender
// respect ADR-0017's one-writer contract", and each of its ten scenarios mounts it through the
// host's data-input channel. This one answers a different question ("which declared event name can
// each host subscribe to using only its own declarative syntax"), and folding four event names plus
// an intentionally unpaired callback-prop into the shared fixture would make every other scenario
// carry surface it has no use for.
//
// Each of the four names separates one host name-derivation rule from another:
//
//   'count-change'   kebab      — the recommended shape; what Vue derives from `onCountChange`
//   'CountChange'    Pascal     — what React 19 and Svelte 5 derive from `onCountChange`
//   'overlay:close'  namespaced — the shape the authoring contract §2 names for boundary seams;
//                                 a synthetic shape that tests colon-namespaced names in general
//                                 (the shipped `OverlayElement` emits `overlay-close`)
//   'countchange'    flat       — separates "the host lowercased the name" from "the host hyphenated
//                                 it": both rules map `onCountChange` somewhere, and only this shape
//                                 tells them apart
//
// Every declaration carries a `{ name }` detail echoing its own event name. A listener records the
// detail it received, so "which name did this listener hear" is read back from the event rather
// than inferred from which `emit` call was in flight: the arm must be measured, not assumed.
import { defineView, eventType, html, signal } from '@statebloom/view';

export const EVENT_NAME_FIXTURE_TAG = 'sb-event-name-fixture';

/** The detail every declared event carries: the event's own name, echoed back so a listener can
 * prove which event reached it. */
export interface EventNameDetail {
  readonly name: string;
}

/**
 * The four declared names, in the order the matrix reports them. Exported so the specification
 * drives the emit loop from the same list the fixture declares. A name in the spec that the fixture
 * never declared would otherwise throw from `emit` (dev) rather than reading as a matrix cell.
 */
export const DECLARED_EVENT_NAMES = [
  'count-change',
  'CountChange',
  'overlay:close',
  'countchange',
] as const;

export type DeclaredEventName = (typeof DECLARED_EVENT_NAMES)[number];

/** Emits one declared event on one element. Handed out through {@link emitterFor}. */
export type FixtureEmitter = (name: DeclaredEventName) => boolean;

// A module-level `WeakMap` keyed by the element rather than a method on the element, for the reason
// `interop-fixture.ts` gives for its own stats map: anything reachable as a property of the element
// is a channel a host could have written, and the specification would then be measuring against a
// value a host may have supplied. `host.emit` is only in scope inside `state()`, so this is also the
// only way out.
const emittersByElement = new WeakMap<Element, FixtureEmitter>();

export function emitterFor(element: Element): FixtureEmitter {
  const emitter = emittersByElement.get(element);
  if (emitter === undefined) {
    throw new Error(
      `no emitter recorded for <${element.tagName.toLowerCase()}> — it has never connected, so its state() factory has not run`
    );
  }
  return emitter;
}

/** The declared default of the unpaired callback-prop below. Annotated rather than cast, per
 * the TypeScript rule against `as` casts; same form as `interop-fixture.ts`'s `NO_CALLBACK`. */
const NO_CALLBACK: ((value: number) => void) | null = null;

const definedTags = new Set<string>();

/**
 * Registers the event-name fixture under `tag`. Idempotent and explicitly called, matching
 * `defineInteropFixture`. A module side effect would define the tag for every host at import, and
 * each host needs its own tag here (see below).
 *
 * The tag is a parameter because every host mounts its own probe and each probe subscribes a
 * different set of listeners. Sharing one tag would still work, but a per-host tag keeps a failure
 * attributable to one host rather than to whichever ran first.
 */
export function defineEventNameFixture(tag: `${string}-${string}` = EVENT_NAME_FIXTURE_TAG): void {
  if (definedTags.has(tag)) return;
  definedTags.add(tag);

  defineView({
    tag,

    // The `events` declaration channel. `host.emit` accepts nothing outside this map, so the four
    // names measured below cannot drift from the four names dispatched, which is what makes a
    // `not-reached` cell trustworthy rather than possibly a typo.
    //
    // Every one keeps the declaration defaults (`bubbles: true`, `composed: true`,
    // `cancelable: false`). A non-bubbling event would confound the measurement: a host that
    // attaches its listener to the element itself would still hear it while one that delegates from
    // a root would not, and this matrix is about the name, not the propagation path.
    events: {
      CountChange: eventType<EventNameDetail>(),
      'count-change': eventType<EventNameDetail>(),
      countchange: eventType<EventNameDetail>(),
      'overlay:close': eventType<EventNameDetail>(),
    },

    // The negative control, and the reason this element declares a callback-prop it never calls.
    // `onCountChange` is the `on*` name the framework hosts intercept as an event registration
    // rather than deliver as a property. The specification asserts it is still at this default
    // after a host has bound it, so a passing matrix cannot come from a host that started
    // delivering `on*` props as properties, which would make the dual-channel question moot and
    // must be visible if it happens.
    properties: {
      onCountChange: NO_CALLBACK,
    },

    state: (_inputs, host) => {
      const emitted = signal(0);

      emittersByElement.set(host, (name: DeclaredEventName): boolean => {
        emitted.set(emitted() + 1);
        return host.emit(name, { name });
      });

      return { emitted };
    },

    template: (state) => html` <p class="emitted" data-testid="emitted">${state.emitted()}</p> `,
  });
}
