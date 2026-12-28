// `declaredOptions(declaration, Base)`: the options of a declaration on an element that has a base class of
// its own, such as a `FormAssociatedElement` (ADR-0041 §6). `declaredElement()` is the base class for every
// other element: it also renders, takes an authored control and puts its additions back.
//
// The options are properties and attributes that share one stored value. Writes are collected: the first
// `optionsChanged()` runs on connect, and after that one runs in a microtask however many options were
// written. It does not run while a required option is missing or the tag has `defer-hydration`.
//
// An option that `Base` already has as a member (`disabled`, `readOnly`) keeps the member of the base.
import {
  acceptOption,
  emitDeclared,
  missingOptions,
  parseOption,
  reportMissing,
} from './declared-element.js';
import { isSkippedAttributeReplay, skipUpgradeAttributeReplay } from './define-view-inputs.js';
import type { ViewEventDeclaration, ViewEventDetailArgs } from './define-view-types.js';
import {
  resolveDeclaration,
  type AnyElementDeclaration,
  type DeclaredSurface,
  type ElementOptions,
  type EventsOf,
  type ResolvedOption,
} from './element-declaration.js';
import { takeOwnProperty } from './upgrade-properties.js';

/** What {@link declaredOptions} adds beside the options. */
export declare abstract class DeclaredOptionsElement<
  D extends AnyElementDeclaration,
> extends HTMLElement {
  /** Resolves once the written options have taken effect, or at once when there are none. */
  public get updateComplete(): Promise<void>;
  /** Options were written, or the element is connected for the first time. */
  protected optionsChanged(): void;
  /** Runs before `value` is stored for the option `name`. Throw to refuse it and keep the old one.
   * For a value written before the tag was defined, the error goes to `reportError` instead and the
   * upgrade goes on without that value. */
  protected checkOption(name: string, value: unknown): void;
  /** Do a pending {@link optionsChanged} now. */
  protected flushOptions(): void;
  /** Fire one of the declaration's events from the tag. Returns `false` when it was cancelled. */
  protected emit<K extends keyof EventsOf<D> & string>(
    name: K,
    ...detail: EventsOf<D>[K] extends ViewEventDeclaration<unknown>
      ? ViewEventDetailArgs<EventsOf<D>[K]>
      : []
  ): boolean;
  public connectedCallback(): void;
}

// oxlint-disable-next-line typescript/no-explicit-any -- the shape TypeScript requires of a mixin
type AnyBase = abstract new (...args: any[]) => HTMLElement;

/** The class {@link declaredOptions} returns: `Base` with the options of the declaration. */
export type DeclaredOptionsClass<D extends AnyElementDeclaration, B extends AnyBase> = B &
  (abstract new (
    // oxlint-disable-next-line typescript/no-explicit-any -- as above
    ...args: any[]
  ) => DeclaredOptionsElement<D> & ElementOptions<D> & DeclaredSurface<D>) & {
    readonly declaration: D;
    readonly observedAttributes: readonly string[];
  };

/** The callbacks a base class may have. */
interface Lifecycle {
  attributeChangedCallback?(name: string, previous: string | null, value: string | null): void;
  connectedCallback?(): void;
}

const settled: Promise<void> = Promise.resolve();

/**
 * Give the elements that extend `Base` the options and events of `declaration`:
 *
 * ```ts
 * class ProfileForm extends declaredOptions(profileDeclaration, FormAssociatedElement<Profile, Draft, Draft>) {
 *   protected override optionsChanged(): void {
 *     this.configure({ user: this.user });
 *   }
 * }
 * ```
 */
export function declaredOptions<D extends AnyElementDeclaration, B extends AnyBase>(
  declaration: D,
  Base: B
): DeclaredOptionsClass<D, B> {
  const definition = resolveDeclaration(declaration);
  const { byAttribute, byName } = definition;
  const base = Base.prototype as HTMLElement & Lifecycle;
  const observed =
    (Base as { readonly observedAttributes?: readonly string[] }).observedAttributes ?? [];

  abstract class WithOptions extends (Base as unknown as typeof HTMLElement) {
    static readonly declaration = declaration;
    static readonly observedAttributes = [
      ...new Set([...observed, ...byAttribute.keys(), 'defer-hydration']),
    ];
    static {
      for (const option of byName.values()) {
        if (option.name in base) continue;
        Object.defineProperty(this.prototype, option.name, {
          configurable: true,
          enumerable: true,
          get(this: WithOptions): unknown {
            return this.#read(option);
          },
          set(this: WithOptions, value: unknown) {
            this.#store(option, acceptOption(this, option, value));
          },
        });
      }
    }

    readonly #values = new Map<string, unknown>();
    #pending = false;
    /** Whether an option was written since the last `optionsChanged()`. */
    #stale = true;
    #update = settled;

    constructor() {
      super();
      // Own properties here were written before the tag was defined; `Base` takes those it has.
      for (const name of Object.keys(this)) {
        const option = name in base ? undefined : byName.get(name);
        if (option === undefined) continue;
        // A throw from a constructor fails the upgrade for good, so a refused value is reported.
        try {
          this.#store(option, acceptOption(this, option, takeOwnProperty(this, name)));
        } catch (error) {
          reportError(error);
          continue;
        }
        if (option.attribute !== undefined && this.hasAttribute(option.attribute)) {
          skipUpgradeAttributeReplay(this, option.attribute);
        }
      }
    }

    get updateComplete(): Promise<void> {
      return this.#update;
    }

    connectedCallback(): void {
      base.connectedCallback?.call(this);
      this.flushOptions();
    }

    attributeChangedCallback(name: string, previous: string | null, value: string | null): void {
      if (observed.includes(name)) base.attributeChangedCallback?.call(this, name, previous, value);
      if (name === 'defer-hydration') {
        if (value === null) this.flushOptions();
        return;
      }
      const option = byAttribute.get(name);
      // `Base` reads an attribute that reflects.
      if (option === undefined || option.reflect || isSkippedAttributeReplay(this, name)) return;
      const next = parseOption(this, option, name, value);
      if (option.name in base) Reflect.set(this, option.name, next ?? option.default);
      else this.#store(option, next);
    }

    emit(name: string, detail?: unknown): boolean {
      return emitDeclared(this, declaration, name, detail);
    }

    optionsChanged(): void {}

    checkOption(_name: string, _value: unknown): void {}

    flushOptions(): void {
      this.#pending = false;
      if (!this.#stale || !this.#isReady()) return;
      if (this.#missing().length > 0) {
        reportMissing(this, declaration, () => this.#missing());
        return;
      }
      this.#stale = false;
      this.optionsChanged();
    }

    #missing(): readonly string[] {
      return missingOptions(definition, (option) => this.#read(option));
    }

    #read(option: ResolvedOption): unknown {
      const value =
        option.name in base ? Reflect.get(this, option.name) : this.#values.get(option.name);
      return value ?? option.default;
    }

    #isReady(): boolean {
      return this.isConnected && !this.hasAttribute('defer-hydration');
    }

    #store(option: ResolvedOption, value: unknown): void {
      if (Object.is(this.#values.get(option.name), value)) return;
      this.checkOption(option.name, value);
      this.#values.set(option.name, value);
      this.#stale = true;
      if (this.#pending || !this.#isReady()) return;
      this.#pending = true;
      this.#update = settled.then(() => {
        if (this.#pending) this.flushOptions();
      });
    }
  }

  return WithOptions as unknown as DeclaredOptionsClass<D, B>;
}
