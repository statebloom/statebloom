// The shared interoperability conformance specification.
//
// One specification, eight hosts. Every case below is written against `HostAdapter`/`HostHandle` and
// nothing framework-specific, which is what makes this a contract rather than several demos that
// happen to agree: a host cannot pass by being handed a weaker assertion, because there is only one
// copy of each assertion.
//
// It runs in two places, unchanged:
//   - `src/conformance.test.ts`: vitest + happy-dom, in the package's `test` stage.
//   - `scripts/check-framework-interop-conformance.mjs`: a real browser, on demand. The two cases
//     marked `requires: 'real-browser'` have assertions only there; ADR-0017's "what happy-dom
//     cannot prove" section is why they are not approximated in both.
//
// Scenarios 1..10 form the required interop matrix, plus four accessibility cases with dedicated
// assertions, plus `nested-callback-in-a-rich-object-prop-3650`, `event-name-shapes-3647`,
// `real-primitive-overlay-close-3650` and `callback-prop-interception-diagnostic-3651`: eighteen in
// all.
import {
  assertDifferentNode,
  assertEqual,
  assertNotNull,
  assertSameNode,
  assertTrue,
  assertWithin,
} from './assert.js';
import {
  DECLARED_EVENT_NAMES,
  defineEventNameFixture,
  emitterFor,
} from '../fixture/event-name-fixture.js';
import { defineOverlay, type OverlayConfiguration } from '@statebloom/view/overlays';
import type { EventSubscriptionForm } from './types.js';
import {
  defineInteropFixture,
  fixtureStats,
  hasFixtureStats,
  INTEROP_FIXTURE_TAG,
} from '../fixture/interop-fixture.js';
import type { FixtureConfig } from '../fixture/interop-fixture.js';
import type { HostAdapter, HostHandle, HostInputs } from './types.js';

export interface ConformanceEnvironment {
  /** Console `warn`/`error` text recorded since the last reset: scenario 9's evidence. */
  consoleMessages(): readonly string[];
  /** A fresh, document-attached element for a host to mount into. */
  createContainer(): HTMLElement;
  /**
   * Press Enter on whatever currently holds focus, as a real OS-level key event. Present only in
   * the real-browser leg: a synthetic `KeyboardEvent` does not drive a native `<button>`'s default
   * activation the same way in every engine, so asserting against one would be asserting against
   * the test environment rather than against keyboard operability.
   */
  pressEnter?: () => Promise<void>;
  /**
   * Whether this environment is a real browser engine. Two cases need one and say so, rather than
   * being approximated:
   *   - Native upgrade (scenario 3). happy-dom does not implement it at all:
   *     `customElements.define` leaves an already-parsed element as a plain `HTMLElement`, and
   *     `customElements.upgrade()` is a no-op there (measured). ADR-0017 names this as one of the
   *     things happy-dom cannot prove.
   *   - Real key input (the keyboard accessibility case), for the reason given on `pressEnter`
   *     above.
   */
  readonly realBrowser: boolean;
  resetConsole(): void;
}

export interface ConformanceCase {
  readonly id: string;
  /** Set where the case needs a real browser engine; the happy-dom leg skips these by name rather
   * than approximating them. See `ConformanceEnvironment.realBrowser`. */
  readonly requires?: 'real-browser';
  run(adapter: HostAdapter, env: ConformanceEnvironment): Promise<void>;
  /** The required-matrix scenario number, `a11y`, or the topic of a case outside the matrix. */
  readonly scenario: string;
  readonly title: string;
}

const CONFIG: FixtureConfig = { items: ['alpha', 'beta'], variant: 'compact' };

function initialInputs(overrides: Partial<HostInputs> = {}): HostInputs {
  return { config: CONFIG, instanceKey: 'first', label: 'first', present: true, ...overrides };
}

/** `Reflect.get`, not a double cast through `unknown`: reading a declared input off the element is a
 * legitimate dynamic read, and the TypeScript rules forbid the cast form. */
function readInput(element: Element, name: string): unknown {
  return Reflect.get(element, name);
}

function text(root: Element, testid: string): string {
  const node = assertNotNull(
    root.querySelector(`[data-testid="${testid}"]`),
    `a [data-testid="${testid}"] node inside <${root.tagName.toLowerCase()}>`
  );
  return (node.textContent ?? '').trim();
}

function requireElement(handle: HostHandle, what: string): HTMLElement {
  return assertNotNull(handle.element(), what);
}

/** Mounts a host over the already-defined shared fixture tag: every case but scenario 3. */
async function mountDefined(
  adapter: HostAdapter,
  env: ConformanceEnvironment,
  overrides: Partial<HostInputs> = {}
): Promise<{ container: HTMLElement; element: HTMLElement; handle: HostHandle }> {
  defineInteropFixture(INTEROP_FIXTURE_TAG);
  const container = env.createContainer();
  const handle = await adapter.mount(container, {
    initial: initialInputs(overrides),
    tag: INTEROP_FIXTURE_TAG,
  });
  const element = requireElement(handle, `the ${adapter.name} host to have rendered the element`);
  return { container, element, handle };
}

/** Clicks the element's own rendered button, inside the host's update boundary. Driving it through
 * `interact` is not ceremony: React reports an un-`act`-wrapped state update as a console error, and
 * scenario 9 asserts the console stayed clean, so an unwrapped click would fail a different case. */
async function clickIncrement(handle: HostHandle): Promise<void> {
  const element = requireElement(handle, 'the element to still be mounted when clicking it');
  const button = assertNotNull(
    element.querySelector<HTMLElement>('[data-testid="increment"]'),
    "the element's rendered increment button"
  );
  await handle.interact(() => button.click());
}

/** `event-name-shapes-3647`'s fixture gets a per-host tag for the same reason `lateUpgradeTag`
 * exists: a failure stays attributable to one host rather than to whichever ran first. */
const EVENT_NAME_TAG_PREFIX = 'sb-event-name-fixture';

/** Scenario 3 needs a tag that is still undefined at mount time. Once any host defines the shared
 * tag no later host could test pre-upgrade replay at all, so each host gets its own. */
function lateUpgradeTag(adapter: HostAdapter): `${string}-${string}` {
  return `${INTEROP_FIXTURE_TAG}-late-${adapter.name}`;
}

/** `real-primitive-overlay-close-3650`'s tag. One tag shared across every host, unlike
 * `EVENT_NAME_TAG_PREFIX`'s per-host suffix: `OverlayElement` is a real, published class registered
 * through `defineElement`'s collision guard, which forbids the same constructor from being
 * registered under two different tags (a synthetic `defineView` fixture mints a fresh class per
 * call, so it has no such restriction). `defineOverlay(tag)` with the same tag on every call is the
 * idempotent no-op path instead, like `mountDefined`'s `defineInteropFixture(INTEROP_FIXTURE_TAG)`
 * call above. */
const OVERLAY_CASE_TAG = 'sb-overlay';

/** This host's declarative binding for `OverlayElement`'s `overlay-close` event: the same
 * kebab-case derivation each host uses for `count-change`, applied to the name a shipped primitive
 * dispatches rather than to a synthetic fixture. Not added to any host's exported `*_EVENT_FORMS`
 * array: those arrays are what `event-name-shapes-3647` iterates against the synthetic fixture, and
 * `overlay-close` is not one of its four declared names.
 */
function overlayCloseForm(adapterName: string): EventSubscriptionForm {
  if (adapterName === 'vue') {
    return {
      authoredAs: 'h(): onOverlayClose',
      binding: 'onOverlayClose',
      reaches: 'overlay-close',
    };
  }
  if (adapterName === 'react' || adapterName === 'svelte' || adapterName === 'preact') {
    return {
      authoredAs: 'onoverlay-close={fn}',
      binding: 'onoverlay-close',
      reaches: 'overlay-close',
    };
  }
  if (adapterName === 'solid') {
    return {
      authoredAs: 'on:overlay-close={fn}',
      binding: 'on:overlay-close',
      reaches: 'overlay-close',
    };
  }
  if (adapterName === 'lit') {
    return {
      authoredAs: '@overlay-close=${fn}',
      binding: '@overlay-close',
      reaches: 'overlay-close',
    };
  }
  if (adapterName === 'angular') {
    return {
      authoredAs: '(overlay-close)="fn($event)"',
      binding: '(overlay-close)',
      reaches: 'overlay-close',
    };
  }
  return {
    authoredAs: "el.addEventListener('overlay-close', fn)",
    binding: 'overlay-close',
    reaches: 'overlay-close',
  };
}

/** The names a host derives from `onCountChange`: React 19/Svelte 5, Vue 3, and Solid's
 * lowercase form. */
const DERIVED_CALLBACK_EVENT_NAMES: readonly string[] = [
  'CountChange',
  'count-change',
  'countchange',
];

/**
 * The form through which this host turns the habitual `onCountChange` prop into a listener, taken
 * from the host's own measured `forms` so its `reaches` is the measured derivation rather than one
 * restated here. React, Vue, Svelte and Solid spell it `onCountChange`. Two hosts have no such
 * interception and get the nearest real equivalent instead: the plain-DOM control's hand-written
 * `addEventListener('CountChange')`, and Angular's `(CountChange)`, the binding Angular's own
 * NG0306 error proposes when `[onCountChange]` is rejected.
 */
function interceptingForm(adapter: HostAdapter): EventSubscriptionForm {
  const support = assertNotNull(
    adapter.eventSubscription,
    `${adapter.name} to declare an eventSubscription capability`
  );
  const bindingByHost: Record<string, string> = {
    angular: '(CountChange)',
    lit: '@CountChange',
    'plain-dom': 'CountChange',
  };
  const binding = bindingByHost[adapter.name] ?? 'onCountChange';
  return assertNotNull(
    support.forms.find((form) => form.binding === binding),
    `${adapter.name} to declare a \`${binding}\` subscription form`
  );
}

/** One macrotask: the diagnostic defers its check by a microtask, and some hosts settle on one too. */
async function settleDiagnostic(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export const CONFORMANCE_CASES: readonly ConformanceCase[] = [
  {
    id: 'scenario-1-primitive-attribute-backed-props',
    async run(adapter, env) {
      const { element, handle } = await mountDefined(adapter, env);

      assertEqual(element.tagName.toLowerCase(), INTEROP_FIXTURE_TAG, 'the rendered tag');
      assertEqual(readInput(element, 'label'), 'first', "the element's `label` input at mount");
      assertEqual(text(element, 'label'), 'first', 'the rendered label');
      // `label` is attribute-backed, which is not the same as "the host wrote an attribute": the
      // framework hosts write the property once the accessor exists. What must hold either way is
      // that the attribute never contradicts the property; a stale attribute would be a real defect.
      const attribute = element.getAttribute('label');
      assertTrue(
        attribute === null || attribute === 'first',
        `the label attribute to be absent or agree with the property, got ${JSON.stringify(attribute)}`
      );

      const rendersBefore = handle.hostRenderCount();
      await handle.update({ label: 'second' });

      assertTrue(handle.hostRenderCount() > rendersBefore, 'the host to have actually rerendered');
      assertSameNode(handle.element(), element, 'the element across a host-driven prop update');
      assertEqual(readInput(element, 'label'), 'second', "the element's `label` after the update");
      assertEqual(text(element, 'label'), 'second', 'the rendered label after the update');
      const updatedAttribute = element.getAttribute('label');
      assertTrue(
        updatedAttribute === null || updatedAttribute === 'second',
        `the label attribute to be absent or agree with the updated property, got ${JSON.stringify(updatedAttribute)}`
      );
    },
    scenario: '1',
    title: 'the host renders the element and sets documented primitive, attribute-backed props',
  },

  {
    id: 'scenario-2-rich-properties-are-not-serialised',
    async run(adapter, env) {
      const { element } = await mountDefined(adapter, env);

      assertTrue(
        Object.is(readInput(element, 'config'), CONFIG),
        'the rich `config` input to be the very object the host passed, by reference'
      );
      assertEqual(
        typeof readInput(element, 'onCountChange'),
        'function',
        'the callback input to have arrived as a function'
      );
      for (const name of ['config', 'count', 'oncountchange', 'on-count-change']) {
        assertEqual(
          element.getAttribute(name),
          null,
          `no "${name}" attribute — property-only inputs must never reach the attribute channel`
        );
      }
      assertEqual(text(element, 'variant'), 'compact', 'the rendered variant, read off the object');
      assertEqual(text(element, 'items'), 'alpha,beta', 'the rendered items, read off the object');
    },
    scenario: '2',
    title: 'rich objects and callbacks arrive as JS properties, by reference, never serialised',
  },

  {
    id: 'scenario-3-pre-definition-property-replay',
    requires: 'real-browser',
    async run(adapter, env) {
      const tag = lateUpgradeTag(adapter);
      assertTrue(
        customElements.get(tag) === undefined,
        `the tag ${tag} to be undefined before this case mounts`
      );

      const container = env.createContainer();
      const handle = await adapter.mount(container, { initial: initialInputs(), tag });
      const element = requireElement(
        handle,
        `the ${adapter.name} host to have rendered the element`
      );
      assertTrue(
        !hasFixtureStats(element),
        'the element to be un-upgraded while its tag is still undefined'
      );

      defineInteropFixture(tag);
      await customElements.whenDefined(tag);

      assertSameNode(handle.element(), element, 'the element across native upgrade');
      assertTrue(
        hasFixtureStats(element),
        'the element to have upgraded and run its state() factory once defined'
      );
      assertTrue(
        Object.is(readInput(element, 'config'), CONFIG),
        'the pre-definition `config` assignment to have been replayed by reference'
      );
      assertEqual(text(element, 'variant'), 'compact', 'the replayed object to have rendered');
      assertEqual(
        text(element, 'label'),
        'first',
        'the pre-upgrade primitive input to have survived'
      );

      // The callback replayed too, proven through a real interaction rather than a read-back, so a
      // value that replayed onto the signal but is not reachable from the template would still fail.
      await clickIncrement(handle);
      assertEqual(handle.emissions().length, 1, 'exactly one emission from the replayed callback');
      assertEqual(handle.emissions()[0], 1, 'the emitted value');
    },
    scenario: '3',
    title: 'a property assigned before the element is defined is replayed after native upgrade',
  },

  {
    id: 'scenario-4-host-rerender-preserves-statebloom-state',
    async run(adapter, env) {
      const { element, handle } = await mountDefined(adapter, env);
      const authorChild = assertNotNull(handle.authorChild(), 'the consumer-authored child');

      await clickIncrement(handle);
      await clickIncrement(handle);
      assertEqual(text(element, 'internal-clicks'), '2', 'the element-owned internal state');

      const stats = fixtureStats(element);
      assertEqual(stats.stateFactoryRuns, 1, 'exactly one state() run for one instance');
      const rendersBefore = handle.hostRenderCount();

      await handle.update({ label: 'rerendered' });
      await handle.rerender();

      assertTrue(
        handle.hostRenderCount() > rendersBefore,
        'the host to have rerendered at least once after the element changed its own state'
      );
      assertSameNode(
        handle.element(),
        element,
        'the element across an identity-preserving rerender'
      );
      assertEqual(
        text(element, 'internal-clicks'),
        '2',
        'the element-owned internal state to have survived the host rerender'
      );
      assertEqual(
        fixtureStats(element).stateFactoryRuns,
        1,
        'state() not to have been re-run by a host rerender'
      );
      assertEqual(text(element, 'label'), 'rerendered', 'the host-owned input to have updated');
      assertSameNode(
        handle.authorChild(),
        authorChild,
        'the projected consumer child across the host rerender'
      );
    },
    scenario: '4',
    title: 'an identity-preserving host rerender updates host-owned inputs and resets nothing else',
  },

  {
    id: 'scenario-5-author-children-one-time-projection',
    async run(adapter, env) {
      const { container, element, handle } = await mountDefined(adapter, env);
      const authorChild = assertNotNull(handle.authorChild(), 'the consumer-authored child');

      assertTrue(
        authorChild.closest('[data-testid="projected"]') !== null,
        "the authored child to have been relocated into the element's projected region"
      );
      assertEqual(
        container.querySelectorAll('[data-testid="author-child"]').length,
        1,
        'exactly one copy of the authored child — it is MOVED, never cloned'
      );

      // The host's own event wiring must survive relocation. React delegates from the root
      // container, while other hosts attach directly; either way the handler only keeps working if
      // the node itself was moved rather than recreated.
      await handle.interact(() => authorChild.click());
      assertEqual(handle.authorChildClicks(), 1, "the host's click handler on the authored child");

      await handle.update({ label: 'after' });
      await handle.rerender();

      assertSameNode(
        handle.authorChild(),
        authorChild,
        'the authored child across a host rerender'
      );
      assertTrue(authorChild.isConnected, 'the authored child to still be connected');
      assertEqual(
        container.querySelectorAll('[data-testid="author-child"]').length,
        1,
        'still exactly one copy of the authored child after a host rerender'
      );
      await handle.interact(() => authorChild.click());
      assertEqual(handle.authorChildClicks(), 2, "the host's click handler after the rerender");
      assertEqual(
        element.querySelectorAll('[data-testid="projected"]').length,
        1,
        'exactly one projected region'
      );
    },
    scenario: '5',
    title:
      'author-provided children follow the one-time projection contract and keep node identity',
  },

  {
    id: 'scenario-6-callback-fires-once-with-the-current-value',
    async run(adapter, env) {
      const { element, handle } = await mountDefined(adapter, env);
      const stats = fixtureStats(element);

      await clickIncrement(handle);
      assertEqual(handle.emissions().length, 1, 'exactly one emission for one click');
      assertEqual(handle.emissions()[0], 1, 'the emitted value');
      assertEqual(stats.emits, 1, "the element's own emission count");

      // The second click's value is `current + 1`, so it is only correct if the first write-back
      // reached the element. This pins "with the current value", not merely "once".
      await clickIncrement(handle);
      assertEqual(handle.emissions().length, 2, 'exactly two emissions for two clicks');
      assertEqual(
        handle.emissions()[1],
        2,
        'the second emitted value to reflect the written-back one'
      );
      assertEqual(stats.emits, 2, "the element's own emission count after the second click");
    },
    scenario: '6',
    title: 'the callback output fires exactly once per interaction, carrying the current value',
  },

  {
    id: 'scenario-7-conditional-removal-and-reconnect',
    async run(adapter, env) {
      const { container, element, handle } = await mountDefined(adapter, env);
      await clickIncrement(handle);
      const stats = fixtureStats(element);

      await handle.update({ present: false });

      assertTrue(!element.isConnected, 'the element to have been removed from the document');
      assertEqual(handle.element(), null, 'the host to have dropped its reference');
      assertEqual(stats.disposals, 1, 'lifecycle cleanup to have run exactly once');

      // Every framework host re-creates the element when its conditional block comes back. This is
      // documented behaviour, not state loss, and it is asserted rather than assumed.
      await handle.update({ present: true });
      const recreated = requireElement(
        handle,
        'a re-rendered element after the condition came back'
      );
      assertDifferentNode(recreated, element, 'a host conditional re-render');
      assertEqual(fixtureStats(recreated).stateFactoryRuns, 1, 'a genuinely fresh instance');
      assertEqual(text(recreated, 'internal-clicks'), '0', 'fresh element-owned state');

      // The documented reconnect contract (the same node re-inserted) is reachable only by moving
      // the node itself, which no framework host does. Re-inserted into its own container so this
      // probe never becomes a second writer inside the host's managed tree.
      const detachedContainer = env.createContainer();
      detachedContainer.append(element);
      assertTrue(element.isConnected, 'the original element to be connected again');
      assertEqual(stats.stateFactoryRuns, 1, 'state() not to be re-run on reconnect');
      assertEqual(stats.disposals, 1, 'the disposer to be terminal, never re-armed on reconnect');
      assertNotNull(
        element.querySelector('[data-testid="author-child"]'),
        'the projected content to have survived reconnect with no re-capture'
      );

      element.remove();
      assertEqual(stats.disposals, 1, 'a second disconnect not to run the terminal disposer again');

      // Tearing the whole host down is the last lifecycle edge, and the one a leak shows up at: the
      // runner asserts a clean console after every case, so a host that complains during unmount
      // fails here rather than somewhere downstream.
      await handle.unmount();
      assertEqual(
        container.querySelectorAll(INTEROP_FIXTURE_TAG).length,
        0,
        'no element left behind after the host unmounted'
      );
    },
    scenario: '7',
    title:
      'conditional removal cleans up once; reinsertion follows the documented reconnect contract',
  },

  {
    id: 'scenario-8-key-change-is-replacement-not-state-loss',
    async run(adapter, env) {
      const { element, handle } = await mountDefined(adapter, env);
      await clickIncrement(handle);
      await clickIncrement(handle);
      assertEqual(
        text(element, 'internal-clicks'),
        '2',
        'the element-owned state before the key change'
      );

      await handle.update({ instanceKey: 'second' });

      const replacement = requireElement(handle, 'an element after the identity key changed');
      assertDifferentNode(replacement, element, 'the element across a changed host identity key');
      assertTrue(!element.isConnected, 'the previous instance to have been removed');
      assertEqual(
        fixtureStats(element).disposals,
        1,
        'the previous instance to have been torn down'
      );
      assertEqual(
        fixtureStats(replacement).stateFactoryRuns,
        1,
        'the replacement to be a genuinely new instance, with its own single state() run'
      );
      // The distinction this scenario pins: an empty counter here is the correct outcome of an
      // instance replacement the host asked for, not scenario 4's state loss.
      assertEqual(text(replacement, 'internal-clicks'), '0', 'the replacement to start fresh');
    },
    scenario: '8',
    title: 'an intentionally changed host key replaces the instance, and that is replacement',
  },

  {
    id: 'scenario-9-no-warnings-and-single-ownership',
    async run(adapter, env) {
      const { container, element, handle } = await mountDefined(adapter, env);
      await clickIncrement(handle);
      await handle.update({ label: 'busy' });
      await handle.rerender();

      assertEqual(
        container.querySelectorAll(INTEROP_FIXTURE_TAG).length,
        1,
        'exactly one custom element in the host tree'
      );
      assertEqual(
        container.querySelectorAll('[data-testid="author-child"]').length,
        1,
        'exactly one authored child — no host/StateBloom double ownership of the subtree'
      );
      assertEqual(
        element.querySelectorAll('[data-testid="increment"]').length,
        1,
        'exactly one rendered increment button'
      );
      // The runner applies the console assertion itself to every case, not just this one: a
      // warning raised anywhere in the matrix is a scenario-9 failure wherever it happens.
      assertEqual(env.consoleMessages().length, 0, 'no console warnings or errors so far');
    },
    scenario: '9',
    title: 'no host warnings, no uncaught errors, no double ownership of the rendered subtree',
  },

  {
    id: 'scenario-10-round-trip-binding-converges',
    async run(adapter, env) {
      const { element, handle } = await mountDefined(adapter, env);
      const stats = fixtureStats(element);

      const rendersBefore = handle.hostRenderCount();
      const templateRunsBefore = stats.templateRuns;

      await clickIncrement(handle);

      // The cycle reached a fixed point: one emission, one host state change, one element update
      // pass, all bounded above, because a lower bound alone would still pass under a loop.
      assertEqual(handle.emissions().length, 1, 'exactly one emission');
      assertEqual(handle.boundCount(), 1, 'the host state the callback drove');
      assertEqual(text(element, 'count'), '1', 'the written-back value, rendered by the element');
      assertWithin(
        handle.hostRenderCount() - rendersBefore,
        1,
        adapter.maxHostRendersPerClick,
        'host renders caused by one round trip'
      );
      assertWithin(
        stats.templateRuns - templateRunsBefore,
        1,
        adapter.maxTemplateRunsPerClick,
        'element template evaluations caused by one round trip'
      );
      assertEqual(stats.emits, 1, "the element's own emission count");

      // The degenerate case: the host writes back a value equal to the one it was just handed. That
      // must terminate, and here it costs the element nothing at all, because `defineView`'s
      // property signal dedupes by `Object.is`.
      const rendersBeforeEqual = handle.hostRenderCount();
      const templateRunsBeforeEqual = stats.templateRuns;
      await handle.writeBack(1);

      assertEqual(
        handle.emissions().length,
        1,
        'an equal-value write-back to emit nothing further'
      );
      assertEqual(stats.emits, 1, 'no further element-side emission');
      assertEqual(
        stats.templateRuns - templateRunsBeforeEqual,
        0,
        'no element update at all for an Object.is-equal input write'
      );
      assertWithin(
        handle.hostRenderCount() - rendersBeforeEqual,
        0,
        adapter.maxHostRendersPerClick,
        'host renders caused by an equal-value write-back'
      );
      assertEqual(text(element, 'count'), '1', 'the rendered value after the equal write-back');

      // A different write-back settles too, and still does not feed the callback back.
      const templateRunsBeforeChange = stats.templateRuns;
      await handle.writeBack(7);
      assertEqual(
        handle.emissions().length,
        1,
        'a host-driven input write never re-enters the callback'
      );
      assertEqual(text(element, 'count'), '7', 'the rendered value after the changed write-back');
      // Exactly one, not `maxTemplateRunsPerClick`. A write-back is one input write, not a click,
      // and it measures 1 on every host; the per-click ceiling would leave a whole template
      // evaluation of slack in the tightest assertion this scenario makes.
      assertEqual(
        stats.templateRuns - templateRunsBeforeChange,
        1,
        'element template evaluations caused by a host-driven input write'
      );
    },
    scenario: '10',
    title: 'the round-trip binding converges within an asserted bound, equal write-back included',
  },

  {
    id: 'a11y-accessible-name-tracks-the-host-owned-input',
    async run(adapter, env) {
      const { element, handle } = await mountDefined(adapter, env, { label: 'Alpha' });
      const region = assertNotNull(
        element.querySelector('.fixture'),
        "the element's labelled region"
      );

      assertEqual(region.getAttribute('role'), 'group', 'the declared role');
      assertEqual(region.getAttribute('aria-label'), 'Alpha', 'the accessible name at mount');

      await handle.update({ label: 'Beta' });

      assertSameNode(
        element.querySelector('.fixture'),
        region,
        'the labelled region node across a host rerender'
      );
      assertEqual(
        region.getAttribute('aria-label'),
        'Beta',
        'the accessible name after a host-driven input change'
      );
      assertEqual(
        text(element, 'label'),
        'Beta',
        'the visible label and the accessible name to agree after the rerender'
      );
    },
    scenario: 'a11y',
    title: 'the accessible name follows the host-owned input across a rerender',
  },

  {
    id: 'a11y-focus-survives-a-host-rerender',
    async run(adapter, env) {
      const { element, handle } = await mountDefined(adapter, env);
      const button = assertNotNull(
        element.querySelector<HTMLElement>('[data-testid="increment"]'),
        "the element's rendered increment button"
      );

      button.focus();
      assertSameNode(document.activeElement, button, 'the focused control before the rerender');

      await handle.update({ label: 'refocused' });
      await handle.rerender();

      assertSameNode(
        element.querySelector('[data-testid="increment"]'),
        button,
        'the focusable control node across a host rerender'
      );
      assertSameNode(document.activeElement, button, 'the focused control after a host rerender');
    },
    scenario: 'a11y',
    title: 'focus held inside the rendered subtree survives a host rerender',
  },

  {
    id: 'a11y-keyboard-operable-control-shape',
    async run(adapter, env) {
      const { element } = await mountDefined(adapter, env);
      const button = assertNotNull(
        element.querySelector<HTMLElement>('[data-testid="increment"]'),
        "the element's rendered increment button"
      );

      assertEqual(button.tagName, 'BUTTON', 'a natively keyboard-operable control');
      assertEqual(button.getAttribute('type'), 'button', 'an explicit button type');
      assertTrue(!button.hasAttribute('disabled'), 'the control not to be disabled');
      assertTrue(
        !button.hasAttribute('aria-hidden'),
        'the control not to be hidden from assistive tech'
      );
      assertTrue(
        button.tabIndex >= 0,
        `the control to be in the tab order, got tabIndex ${button.tabIndex}`
      );
    },
    scenario: 'a11y',
    title: 'the interactive control the host embeds is natively keyboard-operable',
  },

  {
    id: 'a11y-real-enter-key-activates-the-control',
    requires: 'real-browser',
    async run(adapter, env) {
      const pressEnter = assertNotNull(
        env.pressEnter,
        'a real-keyboard capability in this environment'
      );
      const { element, handle } = await mountDefined(adapter, env);
      const button = assertNotNull(
        element.querySelector<HTMLElement>('[data-testid="increment"]'),
        "the element's rendered increment button"
      );

      button.focus();
      assertSameNode(document.activeElement, button, 'the focused control before the keypress');

      // Driven through `interact` so the host's own update boundary spans the keypress: React
      // reports a state update made outside `act` as a console error, and the press comes from
      // outside the page, so nothing else would wrap it.
      await handle.interact(() => pressEnter());

      assertEqual(handle.emissions().length, 1, 'exactly one emission from one real Enter press');
      assertEqual(handle.emissions()[0], 1, 'the emitted value');
      assertEqual(
        text(element, 'internal-clicks'),
        '1',
        'the element-owned state after the keypress'
      );
      assertEqual(text(element, 'count'), '1', 'the written-back value after the keypress');
    },
    scenario: 'a11y',
    title: 'a real Enter keypress activates the control and drives the same round trip',
  },
  {
    id: 'nested-callback-in-a-rich-object-prop-3650',
    async run(adapter, env) {
      // A top-level `on*` prop never arrives (see `property-channel.ts`), and no element in
      // `packages/view/custom-elements.json` or `packages/ui/custom-elements.json` exposes an `on*`
      // field at all. Every published primitive takes its callbacks nested inside one
      // `configuration` object (`sb-checkbox`'s `configuration.onChange`, and so on). This case
      // measures whether a function survives that object channel on every host.
      //
      // `property-channel.ts` records that the hosts deliver a plain object prop by reference, but
      // that alone does not show a nested function arrives intact. The catalog's whole exposure to
      // the collision rests on the answer, so it is measured here rather than inferred from two
      // adjacent measurements.
      const observed: number[] = [];
      const config: FixtureConfig = {
        ...CONFIG,
        onValueChange: (value: number) => {
          observed.push(value);
        },
      };
      const { element } = await mountDefined(adapter, env, { config });

      // The measurement. `config` travels declaratively on every host in this roster (scenario 2
      // asserts the reference identity); the question is only whether the function inside it is
      // still a function on the other side.
      const delivered = readInput(element, 'config');
      const nested = (delivered as FixtureConfig | undefined)?.onValueChange;
      assertEqual(
        typeof nested,
        'function',
        `${adapter.name}: the callback nested inside the rich object prop, after a declarative mount`
      );

      // ...and that calling it reaches the host's closure rather than some detached copy. Svelte's
      // deep `$state` proxies nested objects, so "a function is present" and "that function is the
      // one the host passed" are different claims here.
      assertNotNull(
        nested,
        `${adapter.name}: the nested callback to be present before invoking it`
      );
      nested?.(7);
      assertEqual(
        observed.join(','),
        '7',
        `${adapter.name}: invoking the nested callback reaches the host's own closure`
      );

      // Identity, not just callability. Svelte's deep `$state` proxies nested objects, and a proxy
      // forwards `get`, so a copied or wrapped object would still answer `typeof === 'function'`
      // above and still be invocable. Asserting the object and the function are the very ones the
      // host passed is what distinguishes "the reference travelled" from "something
      // function-shaped is there".
      assertTrue(
        Object.is(delivered, config),
        `${adapter.name}: the object carrying the nested callback is the very one the host passed`
      );
      assertTrue(
        Object.is(nested, config.onValueChange),
        `${adapter.name}: the nested callback is the very function the host passed`
      );
      assertEqual(
        element.getAttribute('config'),
        null,
        `${adapter.name}: no "config" attribute — the object never touched the attribute channel`
      );

      // The vacuity arm. Everything above passes if the read somehow always produces a function.
      // The same mount with no `onValueChange` in the config must produce `undefined`, so the
      // assertions are reading the real value rather than a fixture default or a stale reference.
      const { element: bare } = await mountDefined(adapter, env, { config: CONFIG });
      assertEqual(
        typeof (readInput(bare, 'config') as FixtureConfig | undefined)?.onValueChange,
        'undefined',
        `${adapter.name}: a config with no nested callback delivers no callback`
      );

      // The top-level `on*` collision is not restated here. This host assigns `onCountChange`
      // through its element reference (`property-channel.ts`), because that is the escape hatch
      // scenario 2 pins, so on this fixture the prop is delivered, and asserting otherwise would
      // fail for the wrong reason. The declarative-only measurement lives in
      // `event-name-shapes-3647`, whose fixture never touches an element reference.
    },
    scenario: 'callback-props',
    title:
      'a callback nested inside a rich object prop survives every host, unlike a top-level on* prop',
  },

  {
    id: 'event-name-shapes-3647',
    async run(adapter, env) {
      // Non-vacuity. A host that loses its event-subscription capability must fail this case, not
      // make it disappear: an `if (support === undefined) return` here would be a case that passes
      // by measuring nothing. Every host in the roster declares one, so an absence is a regression
      // rather than a configuration.
      const support = assertNotNull(
        adapter.eventSubscription,
        `${adapter.name} to declare an eventSubscription capability`
      );
      assertTrue(
        support.forms.length > 0,
        `${adapter.name} to declare at least one declarative subscription form`
      );

      const tag: `${string}-${string}` = `${EVENT_NAME_TAG_PREFIX}-${adapter.name}`;
      defineEventNameFixture(tag);

      for (const form of support.forms) {
        const container = env.createContainer();
        const handle = await support.mount(container, { form, tag });
        const element = assertNotNull(
          handle.element(),
          `${adapter.name} to have rendered <${tag}> for form \`${form.binding}\``
        );

        // The positive control, attached outside the host and after it mounted. If `emit` did not
        // dispatch a name, this listener stays silent and the case fails here, so a silent fixture
        // or a mistyped `events` declaration can never be reported as "the host does not reach this
        // name". Without it every cell in the row would read `not-reached` and look like a finding.
        const controlled: string[] = [];
        for (const name of DECLARED_EVENT_NAMES) {
          element.addEventListener(name, (event: Event) => {
            controlled.push(event.type);
          });
        }

        const emit = emitterFor(element);
        for (const name of DECLARED_EVENT_NAMES) emit(name);

        assertEqual(
          controlled.join(','),
          DECLARED_EVENT_NAMES.join(','),
          `the positive control for \`${form.binding}\`: every declared name must actually dispatch`
        );

        // The negative control. The fixture declares `onCountChange` as a callback property and
        // never calls it; every framework host intercepts that name as an event registration
        // instead of delivering it. Asserting the default survives means this row cannot pass on a
        // host that started delivering `on*` props as properties, which would make the
        // dual-channel question moot and must be visible.
        assertEqual(
          readInput(element, 'onCountChange'),
          null,
          `the unpaired onCountChange callback-prop after \`${form.binding}\` mounted`
        );

        // The measurement itself: this form's listener heard `reaches` and nothing else. Asserting
        // the whole received list rather than "did it hear X" pins every negative in the row too, so
        // `reaches: null` is a real claim ("registers no listener") rather than an untested blank.
        assertEqual(
          handle.received().join(','),
          form.reaches ?? '',
          `\`${form.binding}\` (${adapter.name}): the declared names its listener received`
        );

        await handle.unmount();
      }
    },
    scenario: 'event-names',
    title:
      'each declarative subscription form reaches exactly the declared event name it is measured to reach',
  },

  {
    id: 'real-primitive-overlay-close-3650',
    async run(adapter, env) {
      const support = assertNotNull(
        adapter.eventSubscription,
        `${adapter.name} to declare an eventSubscription capability`
      );

      defineOverlay(OVERLAY_CASE_TAG);

      const container = env.createContainer();
      const form = overlayCloseForm(adapter.name);
      const handle = await support.mount(container, { form, tag: OVERLAY_CASE_TAG });
      const element = assertNotNull(
        handle.element(),
        `${adapter.name} to have rendered <${OVERLAY_CASE_TAG}> for \`${form.authoredAs}\``
      );

      // Drive the real close path directly on the element: the same interaction
      // `overlay-element.a11y.test.ts` exercises, through a host-mounted instance. No
      // `handle.interact(...)` wrapper is needed: OverlayElement's close path (no `beforeClose`
      // hook supplied) runs synchronously end to end (`dialog.close()`, the `overlay-close`
      // dispatch, `onClose()`), and nothing here re-renders through the host afterward.
      let onCloseCalled = false;
      const configuration: OverlayConfiguration = {
        content: document.createElement('div'),
        onClose: () => {
          onCloseCalled = true;
        },
        title: 'real-primitive-overlay-close-3650',
      };
      (element as unknown as { configuration: OverlayConfiguration }).configuration = configuration;

      const closeButton = assertNotNull(
        element.querySelector<HTMLButtonElement>('[data-overlay-close]'),
        `${adapter.name}'s mounted OverlayElement to render its own close button`
      );
      closeButton.click();

      // The paired channel, both halves, on a real published primitive: the callback-prop
      // (`onClose`) and the declared event (`overlay-close`), fired from the same call site
      // (`finishClose`). The callback-prop half is a plain function call, but asserting it here
      // keeps "paired" a tested claim rather than proving only the event half.
      assertTrue(onCloseCalled, `${adapter.name}: OverlayConfiguration.onClose fired`);
      assertEqual(
        handle.received().join(','),
        'overlay-close',
        `${adapter.name}'s own declarative binding (\`${form.authoredAs}\`) received the real, ` +
          'shipped `overlay-close` event'
      );

      // The negative control this case is measured against is not re-mounted here: a component
      // exposing only a callback-prop, with no paired declared event, is exactly
      // `event-name-shapes-3647`'s unpaired `onCountChange`, and that case proves every host's own
      // `on*`-derived listener intercepts it and delivers it to nothing. This case is the mirror
      // image on a real, shipped element, not a restatement of the same fixture.

      await handle.unmount();
    },
    scenario: 'callback-props',
    title:
      "OverlayElement's real overlay-close event reaches each host's own declarative binding, " +
      'paired with the onClose callback-prop firing from the same call site',
  },

  {
    id: 'callback-prop-interception-diagnostic-3651',
    async run(adapter, env) {
      // The shared interop fixture under a per-host tag. Per host for two reasons: a failure stays
      // attributable to one host, and the diagnostic warns once per definition, so a shared tag
      // would let the first host's warning hide every later host's.
      const tag: `${string}-${string}` = `${INTEROP_FIXTURE_TAG}-3651-${adapter.name}`;
      defineInteropFixture(tag);
      const form = interceptingForm(adapter);
      const derived = assertNotNull(form.reaches, `\`${form.binding}\` to register a listener`);
      assertTrue(
        DERIVED_CALLBACK_EVENT_NAMES.includes(derived),
        `\`${form.binding}\` (${adapter.name}) to reach a name derived from onCountChange, not ` +
          `"${derived}" — otherwise this case is not exercising the collision at all`
      );

      // Silent arm first, on the same definition the collision arm uses next, so the
      // once-per-definition dedupe cannot be what keeps it quiet. The host's own documented
      // property channel (Vue's `.onCountChange`, a ref / `bind:this` elsewhere) delivers the
      // callback; no warning.
      const wired = await adapter.mount(env.createContainer(), { initial: initialInputs(), tag });
      const wiredElement = requireElement(
        wired,
        `the ${adapter.name} host to have rendered <${tag}>`
      );
      await settleDiagnostic();
      assertEqual(
        typeof readInput(wiredElement, 'onCountChange'),
        'function',
        'the correctly-wired host delivered onCountChange as a property'
      );
      assertEqual(
        env.consoleMessages().join(' | '),
        '',
        'no diagnostic for a correctly-wired callback-prop'
      );
      await wired.unmount();

      // The collision, driven through the host's own declarative binding rather than a synthetic
      // listener, which would only prove the instrumentation sees itself.
      const support = assertNotNull(adapter.eventSubscription, 'the eventSubscription capability');
      const handle = await support.mount(env.createContainer(), { form, tag });
      const element = assertNotNull(
        handle.element(),
        `${adapter.name} to have rendered <${tag}> for \`${form.authoredAs}\``
      );
      await settleDiagnostic();

      assertEqual(
        readInput(element, 'onCountChange'),
        null,
        `\`${form.authoredAs}\` left onCountChange at its declared default — the callback was lost`
      );
      const messages = env.consoleMessages();
      assertTrue(
        messages.some(
          (message) =>
            message.includes(`<${tag}>`) &&
            message.includes('`onCountChange`') &&
            message.includes(`"${derived}"`)
        ),
        `${adapter.name}'s \`${form.authoredAs}\` to produce the SB301 warning naming <${tag}>, ` +
          `onCountChange and "${derived}"; console was: ${JSON.stringify(messages)}`
      );
      // Svelte's probe also registers its other literal attributes (one is `oncount-change`, the
      // Vue derivation), so a second interception warning there is a true report, not noise.
      // Anything that is not an interception warning for this element still fails.
      assertTrue(
        messages.every((message) => message.startsWith(`warn: [SB301] [StateBloom dev] <${tag}>:`)),
        `only SB301 warnings for <${tag}>; console was: ${JSON.stringify(messages)}`
      );
      // The expected warnings are this case's measurement; clearing them is what lets the runner's
      // every-case console assertion keep guarding everything else.
      env.resetConsole();
      await handle.unmount();
    },
    scenario: 'diagnostics',
    title:
      "the dev-only diagnostic names a callback-prop the host's own binding intercepted, and stays " +
      'silent on a correctly-wired one',
  },
];
