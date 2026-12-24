// The host-adapter contract. Every host in the matrix (plain DOM, React, Vue, Svelte, Solid,
// Angular) implements exactly this, and the shared specification is written against it and nothing
// else.
//
// The interface is the reason there is one specification rather than one per host: a scenario can
// only be expressed in terms a host can honour, so anything a framework cannot do shows up here as a
// missing capability rather than as a quietly weakened per-framework assertion.
import type { MountComponent } from '../components/types.js';
import type { FixtureConfig } from '../fixture/interop-fixture.js';

/** The inputs a host owns and writes into the element. `count` is intentionally absent: it is host
 * state fed by the element's own callback (scenario 10), reachable through `writeBack`, not
 * something the specification hands the host at mount. */
export interface HostInputs {
  /** Rich, property-only object input (scenario 2). */
  readonly config: FixtureConfig;
  /** The host's identity key for the element (scenario 8): changing it must replace the instance. */
  readonly instanceKey: string;
  /** Primitive, attribute-backed input (scenario 1). */
  readonly label: string;
  /** Conditional rendering (scenario 7). */
  readonly present: boolean;
}

export interface HostMountOptions {
  readonly initial: HostInputs;
  /** The tag to embed. Parameterised so scenario 3 can use a tag that is still undefined at mount
   * time: once any host defines the shared tag, no later host could test pre-upgrade replay. */
  readonly tag: string;
}

/** A mounted host tree, driven by the specification. Every mutator is async because some hosts
 * (Vue, Svelte) schedule their updates on a microtask and React's `act` returns a thenable;
 * awaiting is what makes "the host has finished rerendering" a fact rather than a hope. */
export interface HostHandle {
  /** The consumer-authored child the host rendered between the element's tags (scenario 5), looked
   * up by identity through the host's own reference, not re-queried from the DOM, so a re-created
   * node is visible as a different node rather than silently found again. */
  authorChild(): HTMLElement | null;
  /** How many times the author child's own host-wired click handler has fired: proves the host's
   * event wiring survived StateBloom relocating that node into the rendered subtree. */
  authorChildClicks(): number;
  /** Host state fed by the element's `onCountChange` callback (scenario 10). */
  boundCount(): number;
  /** The custom element itself, from the host's own reference. */
  element(): HTMLElement | null;
  /** Every value the element's callback has delivered, in order (scenarios 6 and 10). */
  emissions(): readonly number[];
  /** How many times the host component's own render function has run. */
  hostRenderCount(): number;
  /**
   * Run a DOM interaction inside this host's update boundary, then let the host settle. Not
   * ceremony: React reports a state update made outside `act` as a console error, and scenario 9
   * asserts the console stayed clean, so an unwrapped click would fail a different case and read
   * as a StateBloom defect rather than a harness one.
   */
  interact(action: () => Promise<void> | void): Promise<void>;
  /** Force a host rerender with unchanged inputs (scenario 4). */
  rerender(): Promise<void>;
  unmount(): Promise<void>;
  /** Write new host-owned inputs and let the host rerender (scenarios 1, 7, 8). */
  update(patch: Partial<HostInputs>): Promise<void>;
  /** Write host state back into the element's controlled `count` input (scenario 10). */
  writeBack(value: number): Promise<void>;
}

export interface HostAdapter {
  /**
   * This host's declarative custom-event subscription forms, and the event name each is
   * measured to reach. Optional: a host with no declarative event syntax omits it and the matrix
   * records the absence rather than approximating one.
   */
  readonly eventSubscription?: EventSubscriptionSupport;
  /**
   * Upper bound on host render-function runs caused by one element click. Declared per host, not
   * shared: each framework's scheduler batches differently, and a shared ceiling would either be
   * loose enough to hide a regression or tight enough to be wrong somewhere.
   *
   * Every value here is the measured one, not a safe-looking round number. A ceiling with slack in
   * it would let a regression that doubled the host's work pass, which is what this pair of fields
   * exists to prevent. If a framework upgrade moves a number, re-measure and move the declaration
   * deliberately; do not widen it to make a run pass.
   */
  readonly maxHostRendersPerClick: number;
  /** Upper bound on `template()` evaluations caused by one element click. Same reasoning, same
   * measured-not-guessed rule. The plain-DOM control legitimately differs from the framework hosts
   * here; see its adapter for why. */
  readonly maxTemplateRunsPerClick: number;
  mount(container: HTMLElement, options: HostMountOptions): Promise<HostHandle>;
  /** Renders one shipped component from data, for the component cases. */
  readonly mountComponent: MountComponent;
  readonly name: string;
  /** The documented way this host writes a rich JS property rather than an attribute: the
   * "supported input channels" answer. Reported verbatim in the matrix. */
  readonly propertyChannel: string;
  /** The framework version this evidence was recorded against. */
  readonly version: string;
}

// ---------------------------------------------------------------------------------------------
// The declared-event name-shape matrix.
//
// A second, optional adapter capability rather than more members on `HostHandle`: the existing
// handle is the data-input contract the matrix's data-input cases are written against, and event
// subscription is a different question mounted from a different component. A host that has no
// declarative event syntax at all declares the absence by omitting `eventSubscription`, following
// this file's rule that anything a framework cannot do shows up as a missing capability, never as
// a quietly weakened assertion.
// ---------------------------------------------------------------------------------------------

/**
 * One declarative subscription form a host offers, and the event name it is measured to reach.
 *
 * `reaches` is declared per host and pinned by the specification, exactly as
 * {@link HostAdapter.maxHostRendersPerClick} is: the specification emits every declared name and
 * asserts this form's listener fired for `reaches` and for nothing else, so both the positive and
 * every negative are pinned in one pass. `null` therefore means "registers no listener at all", and
 * is pinned by the listener firing for none of the four names.
 *
 * Every value is the measured one. If a framework upgrade moves a derivation rule, re-measure and
 * move the declaration deliberately; do not edit it to make a run pass.
 */
export interface EventSubscriptionForm {
  /**
   * How an adopter writes this form in the host's real authoring syntax, verbatim: `@count-change`
   * for Vue, `oncount-change={fn}` for React and Svelte. Reported in the matrix, because `binding`
   * below is the render-function key, which is not always what an adopter types.
   */
  readonly authoredAs: string;
  /** The key this host's render call or template uses, verbatim. Identifies the form in results. */
  readonly binding: string;
  /** The declared event name this form is measured to subscribe to, or `null` for no listener. */
  readonly reaches: string | null;
}

/** A mounted event-subscription probe. Intentionally tiny: the only thing it can do besides report
 * is hand back the element, and the element is needed to emit, never to subscribe. */
export interface EventProbeHandle {
  /** The element, from the host's own reference. The specification uses it to emit and to read the
   * unpaired callback-prop for the negative control, and for nothing else. */
  element(): HTMLElement | null;
  /**
   * The declared event names this mount's listener actually received, in order, read from each
   * event's own `type` and cross-checked against its `detail.name`. Read back rather than counted so
   * a listener that fired for the wrong name is distinguishable from one that fired for the right
   * one; a bare count cannot tell those apart.
   */
  received(): readonly string[];
  unmount(): Promise<void>;
}

export interface EventProbeMountOptions {
  /**
   * The one form to bind on this mount.
   *
   * One form per mount, not the whole row at once, for a measured reason: binding two Vue keys that
   * resolve to the same event name (`onCountChange` and `on:count-change` both reach
   * `count-change`) leaves only the first in prop order registered, deterministically and with no
   * warning. Vue's invoker cache is keyed by the parsed event name rather than by the raw key, so
   * the second patch replaces the first.
   *
   * A whole-row mount therefore reports `on:count-change -> (nothing)`, a false negative: measured
   * alone it reaches `count-change` cleanly. One form per mount removes the confound by
   * construction rather than by remembering to avoid it.
   */
  readonly form: EventSubscriptionForm;
  /** The tag to embed. Per-host, so a failure is attributable to one host. */
  readonly tag: string;
}

/** A host's declarative event-subscription capability. */
export interface EventSubscriptionSupport {
  /**
   * Every declarative form this host offers for subscribing to a custom event. Declared by the host
   * because the vocabulary is the host's own. The specification drives whatever is here and asserts
   * each form's measured `reaches`, so it stays one specification rather than one per host.
   */
  readonly forms: readonly EventSubscriptionForm[];
  /**
   * A name shape this host cannot express as a declarative binding at all, with the reason.
   * Distinct from a form whose `reaches` is `null`: that one compiles and registers nothing, this
   * one cannot be written down. Svelte is the case (`onoverlay:close` is a directive to its parser,
   * not an attribute name), and recording it here keeps "we did not test it" from reading like "it
   * does not work".
   */
  readonly inexpressible: readonly { readonly reason: string; readonly shape: string }[];
  mount(container: HTMLElement, options: EventProbeMountOptions): Promise<EventProbeHandle>;
}
