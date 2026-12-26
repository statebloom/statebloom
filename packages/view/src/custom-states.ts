// Unforgeable UI-state exposure for owned elements: a writer for `ElementInternals.states`.
//
// ADR-0008 exposes each unit of UI state on the state-bearing node so a consumer can style it. A
// `data-*` attribute can be written by anyone, so it cannot carry state the element owns.
// `internals.states` (a `CSSStateSet`) is writable only from inside the element, and
// `sb-select-item:state(selected)` is the styling hook. ADR-0008 §6 and §7 list which nodes use this
// and which keep `data-*`.
//
// Rules:
//   - Presence only. A valued pair collapses to its "true" side (`open`, never `closed`; `on`, never
//     `off`), and the absent case is styled by the base rule.
//   - No `data-*` fallback branch (ADR-0011's §2 exception): a fallback reopens the forgery hole.
//   - `set()` is the only writer of both the live set and the `#present` record and writes both in
//     the same call, so they cannot drift. `has()` reads the record, which behaves the same where
//     jsdom lacks `states` and happy-dom lacks `attachInternals()`.
//   - The record is not a DOM attribute: no selector reaches it, so it is not a second styling
//     channel. Whether `:state()` matches needs a real browser engine; `custom-states.test.ts`
//     asserts it in Vitest Browser Mode.
//
// Design decisions and rejected alternatives: packages/view/DESIGN.md, `custom-states.ts`.

/**
 * Writes a primitive's own UI state to `ElementInternals.states`, so it can be styled with
 * `:state(name)` and cannot be forged from outside the element. One instance per host element.
 *
 * Constructed with an accessor rather than a handle because `attachInternals()` may be called at most
 * once per element: the host's single handle is owned by {@link AriaDefaults.internals} and this
 * writer shares it. Passing `() => null` models an environment with no `ElementInternals`.
 */
export class CustomStates {
  readonly #internals: () => ElementInternals | null;
  /** The states this element has set; see the module header for why this is the read path. */
  readonly #present = new Set<string>();

  constructor(internals: () => ElementInternals | null) {
    this.#internals = internals;
  }

  /** Add `name` when `present`, delete it otherwise. Idempotent. */
  public set(name: string, present: boolean): void {
    if (present) this.#present.add(name);
    else this.#present.delete(name);
    // `states` is absent in jsdom 29 and the whole handle is null in happy-dom. Guard both, or a
    // suite running under either that mounts one of these elements throws on its first sync.
    const states = this.#internals()?.states;
    if (states === undefined) return;
    if (present) states.add(name);
    else states.delete(name);
  }

  /** Whether this element has set `name`. Read-only: there is no path from here to a mutation. */
  public has(name: string): boolean {
    return this.#present.has(name);
  }
}
