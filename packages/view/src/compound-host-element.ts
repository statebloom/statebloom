// The shared base for StateBloom compound primitives (ADR-0010). Every compound (Select in
// overlays/select.ts, RadioGroup, ToggleGroup, Accordion) inherits this one
// non-template-rendering `ReactiveControllerHost`.
//
// Why not `defineView`: `defineView` owns and re-renders the element's light DOM. A compound Root
// must not: its light-DOM children are the parts (the view), authored by the consumer. This base
// therefore renders nothing itself; it only fans the `ReactiveController` lifecycle edges out from
// `connectedCallback`/`disconnectedCallback` (via `connectHost`/`disconnectHost`) so a
// `ContextProvider`/`ContextConsumer`/`AnchorController`/`RovingTabindexController` attaches to a
// compound Root or part as it would to any other host. Parts re-sync through their own `effect()`
// reading the context signals, not a host render loop, so `requestUpdate` is a no-op that satisfies
// the structural `ReactiveControllerHost` contract without scheduling anything.
import { AriaDefaults } from './aria-defaults.js';
import { ControllerRegistry } from './controller-registry.js';
import { CustomStates } from './custom-states.js';
import { HTMLElementBase } from './html-element-base.js';
import { nameCheck } from './name-check-gate.js';
import type { ReactiveController, ReactiveControllerHost } from './reactive-controller.js';
import { upgradeProperties } from './upgrade-properties.js';

/** `updateComplete` of every compound element: they share one settled promise. */
const settledUpdate: Promise<boolean> = Promise.resolve(true);

/** Base class for compound primitives: a `ReactiveControllerHost` that renders nothing itself and
 * fans the controller lifecycle out through `connectHost`/`disconnectHost`. */
export abstract class CompoundHostElement
  extends HTMLElementBase
  implements ReactiveControllerHost
{
  readonly #controllers = new ControllerRegistry();
  #ariaDefaults: AriaDefaults | undefined;
  #customStates: CustomStates | undefined;

  addController(controller: ReactiveController): void {
    this.#controllers.add(controller);
  }

  removeController(controller: ReactiveController): void {
    this.#controllers.remove(controller);
  }

  /** Parts re-sync through their own `effect()`, so there is no host render loop to schedule. */
  requestUpdate(): void {}

  readonly updateComplete: Promise<boolean> = settledUpdate;

  /** Subclasses call this from `connectedCallback` after their own setup; fans `hostConnected`.
   * Isolated: one controller throwing does not stop its siblings' acquire; the error is rethrown
   * afterwards (an `AggregateError` when several throw). */
  protected connectHost(): void {
    this.#controllers.connect();
    nameCheck?.(this, { internals: () => this.#ariaDefaults?.internals });
  }

  /**
   * This element's writer for default role/ARIA-state semantics; see `aria-defaults.ts` for why a
   * default is written to both `ElementInternals` and the DOM attribute. Every compound Root and
   * part that owns a `role` or an `aria-expanded`/`-selected`/`-disabled`/`-checked` default goes
   * through this instead of `setAttribute`, so an author-supplied value survives every re-sync.
   *
   * Lazy: nothing is allocated until a subclass declares a default, so compounds that own no ARIA
   * default (including many list-rendered instances) pay nothing. It also owns the element's single
   * `ElementInternals` handle; see {@link AriaDefaults.internals} for why form-associated compounds
   * must share it rather than call `attachInternals()` themselves.
   */
  protected get ariaDefaults(): AriaDefaults {
    return (this.#ariaDefaults ??= new AriaDefaults(this));
  }

  /**
   * This element's writer for its own UI state: `internals.states` + `:state()`, which a consumer
   * can style but cannot forge, used instead of ADR-0008 `data-*` attributes on every part that
   * owns state. See `custom-states.ts` for the mechanism and ADR-0008 §6 and §7 for which nodes it
   * applies to (only real custom elements; a plain templated child keeps `data-*`).
   *
   * `protected`, so only the element writes its own state. Lazy for the same reason as
   * `ariaDefaults`: list-rendered parts that own no custom state allocate nothing. It shares
   * `ariaDefaults`'s single `ElementInternals` handle, because `attachInternals()` may be called at
   * most once per element.
   */
  protected get customStates(): CustomStates {
    return (this.#customStates ??= new CustomStates(() => this.ariaDefaults.internals));
  }

  /**
   * Whether this element has set the custom state `name`: the read side of {@link customStates},
   * public so a consumer or test can observe state without being able to set it. There is no public
   * writer, so state cannot be forged from outside the element.
   *
   * In a real engine the authority is `internals.states`, and `name` is styled as
   * `:state(name)`. This returns the element's own record of what it set, which is the same thing by
   * construction (nothing else can write either) and is also readable in jsdom/happy-dom, where
   * `CSSStateSet` does not exist at all.
   */
  public hasCustomState(name: string): boolean {
    return this.customStates.has(name);
  }

  /**
   * Re-apply `names` written on this element before its tag was defined (see
   * `upgrade-properties.ts`): each such own property is deleted and assigned again through the
   * accessor. Subclasses call it from `connectedCallback`, where their private state exists, placed
   * so the re-applied write outranks the authored attribute (it is the newer write). Not the
   * constructor: this base runs before a subclass's fields are initialised, and the upgrade replays
   * observed attributes after the constructor, which would overwrite the re-applied value.
   */
  protected upgradeProperties(...names: readonly string[]): void {
    upgradeProperties(this, names);
  }

  /** Subclasses call this from `disconnectedCallback`; fans `hostDisconnected` in reverse order,
   * isolated like {@link connectHost}. */
  protected disconnectHost(): void {
    this.#controllers.disconnect();
  }
}
