// The one StateBloom component every host in this matrix embeds.
//
// There is a single fixture rather than one per framework so the matrix tests one contract rather
// than several bespoke demos: a per-framework fixture would let a host pass by being handed an
// easier component. Everything the ten required scenarios need is folded into this one element,
// and each declaration below names the scenario it exists for.
//
// Built on `@statebloom/view/view`, the lean entry, not the root barrel, so this package's evidence
// is about the entry an adopter is told to import.
import { defineView, html, signal } from '@statebloom/view/view';

export const INTEROP_FIXTURE_TAG = 'sb-interop-fixture';

/** The rich object input (scenario 2): a real object, asserted to arrive by reference and never
 * stringified through an attribute. `label` is intentionally not part of it: that one travels the
 * attribute channel, so the two channels can be told apart in one element. */
export interface FixtureConfig {
  readonly items: readonly string[];
  /**
   * A callback nested inside the rich object prop.
   *
   * This field is not a top-level `on*` prop, and that is the point. A top-level `onCountChange` is
   * intercepted by the framework hosts and never arrives, while a plain object prop is delivered
   * by reference. Those two facts together predict that a callback carried inside the object
   * survives, and this field lets the matrix measure it instead of predicting it. The
   * published elements take functions this way, such as the `cell` of a column of `sb-table`.
   *
   * Optional so the other scenarios' `CONFIG` stays valid unchanged.
   */
  readonly onValueChange?: ((value: number) => void) | undefined;
  readonly variant: string;
}

/** Per-instance counters the spec reads to bound "how many times did this element update": the
 * quantities scenario 10 has to assert exactly, since a test that only asserts "the value is right"
 * still passes under an unbounded loop.
 *
 * A module-level `WeakMap` keyed by the element, not a property on the element: a counter exposed as
 * a declared input would itself be a host-writable channel, and the spec would then be reading a
 * number a host could have written. */
export interface FixtureStats {
  /** `host.addDisposer` runs (scenario 7): teardown must happen, and happen exactly once. */
  disposals: number;
  /** `onCountChange` invocations. The fuse below throws past `EMIT_FUSE`. */
  emits: number;
  /** `state()` invocations: one per element instance, so scenario 8's key-driven replacement is
   * distinguishable from scenario 4's identity-preserving rerender by construction. */
  stateFactoryRuns: number;
  /** `template()` evaluations: StateBloom-side updates, however they were triggered. */
  templateRuns: number;
}

const statsByElement = new WeakMap<Element, FixtureStats>();

/** A runaway round-trip binding is the failure scenario 10 exists to catch. Without a fuse it would
 * present as a hung test run (or an out-of-memory kill) rather than a failure with a message, so the
 * fixture stops itself and names what happened. 25 is far above every asserted count in the spec
 * (the largest is 1) and far below anything that takes measurable time. */
const EMIT_FUSE = 25;

export function fixtureStats(element: Element): FixtureStats {
  const stats = statsByElement.get(element);
  if (stats === undefined) {
    throw new Error(
      `no fixture stats recorded for <${element.tagName.toLowerCase()}> — it has never connected, so its state() factory has not run`
    );
  }
  return stats;
}

export function hasFixtureStats(element: Element): boolean {
  return statsByElement.has(element);
}

/** The initial `config` value. A named constant, not an inline literal, so a host can assert
 * "the element received the very object I passed" against a stable reference. */
export const DEFAULT_CONFIG: FixtureConfig = { items: [], variant: 'default' };

/** Declared defaults for the two `properties` entries whose type is wider than their default value.
 * Written as explicitly-annotated constants rather than `null as ((v: number) => void) | null`,
 * because the TypeScript rules forbid `as` casts outside validated boundaries and an
 * annotated constant infers the same type with no cast at all. */
const NO_CALLBACK: ((value: number) => void) | null = null;

const definedTags = new Set<string>();

/**
 * Registers the fixture under `tag`. Idempotent, and explicitly called, never a module side effect,
 * because scenario 3 needs a host to mount before the definition exists, which is only expressible
 * if importing this module does not itself define the element.
 *
 * The tag is a parameter for the same scenario: once any host has defined the shared tag, no later
 * host could test pre-upgrade replay against it, so each host's late-upgrade case gets its own tag.
 */
export function defineInteropFixture(tag: `${string}-${string}` = INTEROP_FIXTURE_TAG): void {
  if (definedTags.has(tag)) return;
  definedTags.add(tag);

  defineView({
    tag,

    // Scenario 1: the documented primitive, attribute-backed channel. Observed as `label`,
    // settable as a property, coerced from the attribute string.
    props: { label: 'unset' },

    // Scenario 2: the rich, property-only channel: an object and a callback, never coerced, never
    // reflected to an attribute. Scenario 10: `count` is the controlled input a host writes back
    // into after the element's callback drove host state.
    properties: {
      config: DEFAULT_CONFIG,
      count: 0,
      onCountChange: NO_CALLBACK,
    },

    state: (inputs, host) => {
      const stats: FixtureStats = {
        disposals: 0,
        emits: 0,
        stateFactoryRuns: 0,
        templateRuns: 0,
      };
      const existing = statsByElement.get(host);
      // A reconnect does not re-run `state()`, so reaching here twice for one element would be a
      // real regression rather than a bookkeeping detail. Carry the old counts forward and let the
      // spec's exact-count assertions fail instead of silently resetting to zero.
      if (existing !== undefined) {
        stats.disposals = existing.disposals;
        stats.emits = existing.emits;
        stats.stateFactoryRuns = existing.stateFactoryRuns;
        stats.templateRuns = existing.templateRuns;
      }
      stats.stateFactoryRuns += 1;
      statsByElement.set(host, stats);

      host.addDisposer(() => {
        stats.disposals += 1;
      });

      // StateBloom-owned internal state (scenario 4): nothing outside this element can write it, so
      // a host rerender that resets it is a contract violation the spec can see directly.
      const internalClicks = signal(0);

      const emit = (next: number): void => {
        stats.emits += 1;
        if (stats.emits > EMIT_FUSE) {
          throw new Error(
            `round-trip binding did not converge: onCountChange fired more than ${EMIT_FUSE} times`
          );
        }
        const callback = inputs.onCountChange();
        if (callback !== null) callback(next);
      };

      return { emit, internalClicks, stats };
    },

    template: (state, inputs) => {
      state.stats.templateRuns += 1;
      const config = inputs.config();
      return html`
        <div class="fixture" aria-label=${inputs.label()} role="group">
          <p class="label" data-testid="label">${inputs.label()}</p>
          <p class="variant" data-testid="variant">${config.variant}</p>
          <p class="items" data-testid="items">${config.items.join(',')}</p>
          <p class="count" data-testid="count">${inputs.count()}</p>
          <p class="internal-clicks" data-testid="internal-clicks">${state.internalClicks()}</p>
          <button
            type="button"
            class="increment"
            data-testid="increment"
            @click=${() => {
              state.internalClicks.set(state.internalClicks() + 1);
              state.emit(inputs.count() + 1);
            }}
          >
            increment
          </button>
          <div class="projected" data-testid="projected">${inputs.content}</div>
        </div>
      `;
    },
  });
}
