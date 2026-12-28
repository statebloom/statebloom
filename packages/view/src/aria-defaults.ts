// Dual-channel default ARIA semantics for owned elements.
//
// A StateBloom primitive that owns a role or an ARIA state re-asserts it on every connect/sync. A
// bare `this.setAttribute('role', 'combobox')` would put the element's default and the consumer's
// override in the same slot, so a consumer who set `role` themselves would have it overwritten by
// the next re-sync. `AriaDefaults` tracks which value the element itself last wrote and leaves the
// attribute alone once it holds anything else.
//
// Why both channels, not `ElementInternals` alone. The standard's answer to that collision is ARIA
// reflection on `ElementInternals` (Baseline since October 2023): `internals.role = 'combobox'`
// establishes a default that sits underneath any author attribute in the accessibility tree, so an
// author override always wins without the two contending for the same slot. That is the correct
// layering, and this module sets it unconditionally.
//
// It is not sufficient on its own. `ElementInternals` is a private handle that nothing outside the
// element can reach, so no in-page tool can observe it. Against the versions pinned in this repo,
// axe-core 4.11.1, dom-accessibility-api 0.6.3 and playwright-core contain no references to
// `ElementInternals`, and `getRole()` returns `null` for an internals-reflected role while
// returning the value for an attribute one. Without the attribute, the repo's a11y verification
// (the axe scans in `ui-check`/`a11y-check` and the CSS-selector locators in ``)
// could not see these semantics, and some checks would fail outright: a menubar host whose
// `role="menubar"` lived only in internals leaves its `role="menuitem"` children failing axe's
// `aria-required-parent`.
//
// So the attribute is the channel every consumer, stylesheet and audit tool reads, and `internals`
// carries the same default as the spec-correct fallback layer. When both are present the attribute
// wins in a real accessibility tree, which is the intended precedence; the internals value only
// takes effect if the attribute is removed. The redundancy is intentional.
//
// Copies. `cloneNode(true)` and an `innerHTML` round trip copy the attributes and not the memory of the
// element, so a copy would take every value the original wrote for the author's and never update it.
// The element therefore lists what it wrote in `data-aria-defaults`, value included:
// `role,radio;aria-checked,true`. A copy counts an attribute as its own only while it holds the listed
// value, which is the rule the original follows from memory: an attribute the author wrote first is not
// listed, and one the author changed later no longer matches. Markup without the list (written by hand
// or by a server) is the author's throughout.
//
// Scope: only the six attributes below, the ones a primitive owns as a default. Attributes
// carrying per-instance wiring rather than a default semantic (`aria-controls`, `aria-labelledby`,
// `aria-activedescendant`, `aria-haspopup`, …) are not reflected: they name other nodes, so there
// is no meaningful default to fall back to. ADR-0008 `data-*` state attributes remain the styling
// hook;
// this module never participates in styling (`pnpm run check:aria-styling` keeps styles off the ARIA
// attributes the library writes).

/** The attributes a primitive may own as a default semantic. */
export type AriaDefaultAttribute =
  | 'aria-checked'
  | 'aria-disabled'
  | 'aria-expanded'
  | 'aria-orientation'
  | 'aria-selected'
  | 'role';

/** The `ElementInternals` property that holds each default. */
const REFLECTED_BY = {
  'aria-checked': 'ariaChecked',
  'aria-disabled': 'ariaDisabled',
  'aria-expanded': 'ariaExpanded',
  'aria-orientation': 'ariaOrientation',
  'aria-selected': 'ariaSelected',
  role: 'role',
} as const satisfies Record<AriaDefaultAttribute, keyof ARIAMixin>;

/** Lists the values an element wrote, for a copy of its markup; see "Copies" in the module header. */
const RECORD_ATTRIBUTE = 'data-aria-defaults';

/**
 * Writes a primitive's default role/ARIA state to both `ElementInternals` and the matching DOM
 * attribute, and never overwrites a value the author supplied. One instance per host element.
 */
export class AriaDefaults {
  readonly #host: HTMLElement;
  /** `undefined` = not attempted yet; `null` = this environment has no `attachInternals()`. */
  #internals: ElementInternals | null | undefined = undefined;
  /** The last value this element wrote per attribute: the ownership record. */
  readonly #written = new Map<AriaDefaultAttribute, string>();
  /** `#written` as {@link RECORD_ATTRIBUTE} lists it. */
  #record = '';

  constructor(host: HTMLElement) {
    this.#host = host;
  }

  /**
   * The host's single `ElementInternals` handle, attached on first use, or `null` where the
   * environment does not implement `attachInternals()` (happy-dom 20 does not, and several test
   * suites run under it). Exposed because `attachInternals()` may be called at most once per
   * element: a form-associated host must share this handle for `setFormValue`/`setValidity` rather
   * than attach
   * its own.
   */
  public get internals(): ElementInternals | null {
    if (this.#internals === undefined) {
      this.#internals =
        typeof this.#host.attachInternals === 'function' ? this.#host.attachInternals() : null;
    }
    return this.#internals;
  }

  /**
   * Set the element's default for `attribute`. Always reflected onto `ElementInternals`; also written
   * as a DOM attribute unless the author has taken that attribute over (see {@link authorOwns}).
   * `null` withdraws the default, for a state the element's current role does not support: the
   * attribute this element wrote is removed, and an author's value stays.
   */
  public set(attribute: AriaDefaultAttribute, value: string | null): void {
    this.#reflect(attribute, value);
    if (this.authorOwns(attribute)) return;
    const host = this.#host;
    if (value === null) host.removeAttribute(attribute);
    else if (host.getAttribute(attribute) !== value) host.setAttribute(attribute, value);
    if ((this.#written.get(attribute) ?? null) !== value) {
      if (value === null) this.#written.delete(attribute);
      else this.#written.set(attribute, value);
      this.#record = [...this.#written].join(';');
    }
    if ((host.getAttribute(RECORD_ATTRIBUTE) ?? '') !== this.#record) {
      host.setAttribute(RECORD_ATTRIBUTE, this.#record);
    }
  }

  /**
   * Whether the DOM attribute currently holds a value this element did not write, i.e. the author
   * owns it and re-syncs must leave it alone. An attribute the author removes falls back to the
   * element, which re-asserts its default on the next sync.
   */
  public authorOwns(attribute: AriaDefaultAttribute): boolean {
    this.#adopt();
    const current = this.#host.getAttribute(attribute);
    return current !== null && current !== this.#written.get(attribute);
  }

  /** Take over the values a copied or refreshed element carries from the one that wrote them. */
  #adopt(): void {
    const record = this.#host.getAttribute(RECORD_ATTRIBUTE);
    if (!record || record === this.#record) return;
    for (const entry of record.split(';')) {
      const [name, value] = entry.split(',') as [AriaDefaultAttribute, string];
      if (this.#host.getAttribute(name) === value) this.#written.set(name, value);
    }
    this.#record = [...this.#written].join(';');
  }

  // Only a changed value is written. WebKit reports every write to `ElementInternals` to assistive
  // technology as a change, even of the same value (it checks that for attributes only), and VoiceOver
  // then says the state over what it is reading (#466).
  #reflect(attribute: AriaDefaultAttribute, value: string | null): void {
    const internals = this.internals;
    if (internals === null) return;
    const property = REFLECTED_BY[attribute];
    if (internals[property] !== value) internals[property] = value;
  }
}
