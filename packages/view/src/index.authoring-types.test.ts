// Pins that the authoring types a `defineView` component needs once its `state` factory outgrows an
// inline arrow are nameable from the root entry.
//
// Why a separate file: `define-view.test.ts` imports the leaf `./define-view.js`, which exports these
// names whether or not the entry re-exports them, so a pin there would be vacuous.
//
// Why a type-level pin and not a name-resolution one: `expect(typeof x)` cannot see an interface,
// and a bare `import type { DefineViewHost }` only proves the name resolves. The contract is
// ergonomic: `state`'s second parameter is a `DefineViewHost`, so an author who writes `state` as a
// standalone, explicitly annotated function (rather than an inline arrow whose parameters
// TypeScript infers) must be able to spell the annotation from the entry point they import
// `defineView` from. Both factories below are written in that shape, and `tsc` (which covers this
// package's `src/**/*`, test files included) enforces it. The runtime assertions after them make sure
// vitest executes the file, so it is not a typecheck-only artifact.
//
// `AriaDefaults` is one of them because `defineView` hands a component an instance of it
// (`host.ariaDefaults`).
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import {
  AriaDefaults,
  defineView,
  eventType,
  html,
  signal,
  type AriaDefaultAttribute,
  type DefineViewHost,
  type DefineViewOptions,
  type InputAccessors,
  type PropAccessors,
  type ReadonlySignal,
  type Signal,
  type ViewEventDeclaration,
} from './index.js';

const freshTag = (): `${string}-${string}` => statebloomFreshTag('sb-authoring-types-test');

afterEach(() => {
  cleanup();
});

// --- every type written out: DefineViewHost + AriaDefaults + AriaDefaultAttribute --------------------

type DisclosureProps = { label: string };
type DisclosureEvents = { 'toggle-change': ViewEventDeclaration<{ open: boolean }> };
type DisclosureCssStates = { open: boolean };
type DisclosureState = {
  label: ReadonlySignal<string>;
  open: ReadonlySignal<boolean>;
  toggle(): void;
};

/** Records what the standalone factory did, so the runtime assertions have something to read. */
const disclosureLog: { disposed: number } = { disposed: 0 };

/**
 * A `state` factory written the way a real component writes one once it stops fitting in an inline
 * arrow: standalone, hoisted out of the `defineView` call, and explicitly annotated. Every type in
 * the signature and body comes from `./index.js`, the entry point an application imports
 * `defineView` from, so this does not compile unless that entry point exports all of them.
 */
function createDisclosureState(
  inputs: InputAccessors<DisclosureProps>,
  host: DefineViewHost<DisclosureEvents, DisclosureCssStates>
): DisclosureState {
  const open: Signal<boolean> = signal(false);
  // `host.ariaDefaults` is handed out by an API this entry exports, so its type has to be nameable
  // from it too. The explicit annotation is required: an inferred `const` would compile with
  // `AriaDefaults` unexported and prove nothing.
  const ariaDefaults: AriaDefaults = host.ariaDefaults;
  const expanded: AriaDefaultAttribute = 'aria-expanded';
  ariaDefaults.set('role', 'group');
  ariaDefaults.set(expanded, 'false');
  host.addDisposer(() => {
    disclosureLog.disposed += 1;
  });
  return {
    label: inputs.label,
    open,
    toggle(): void {
      const next = !open();
      open.set(next);
      host.cssStates.set('open', next);
      ariaDefaults.set(expanded, String(next));
      host.emit('toggle-change', { open: next });
    },
  };
}

// --- the default type arguments --------------------------------------------------------------------

/** Records the counter factory's disposer, per the note on {@link disclosureLog}. */
const counterLog: { disposed: number } = { disposed: 0 };

/**
 * The same standalone shape against the default type arguments of both authoring types: the annotation an author writes for a component that declares no props, no
 * property-only inputs, no events and no CSS states. That is the common case, and the one where
 * spelling the generics out would be pure ceremony.
 *
 * Both `InputAccessors` and `DefineViewHost` are written bare here, so this does not compile if
 * either default is removed (an author would otherwise have to write
 * `InputAccessors<Record<never, never>, Record<never, never>>`, retyping the library's default).
 */
function createCounterState(
  _inputs: InputAccessors,
  host: DefineViewHost
): { count: Signal<number> } {
  const count = signal(0);
  host.addDisposer(() => {
    counterLog.disposed += 1;
  });
  return { count };
}

// --- the defaults are the library's own, not merely present -------------------------------------

/**
 * Invariant type equality (the conditional-type identity trick). A plain `extends` check is
 * bivariant enough to accept a widened default, which is exactly the failure this has to catch.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/**
 * Omitting the arguments above proves a default exists. It does not prove which one, and the
 * default must match `DefineViewOptions`' own: a different default would be worse than none, since
 * the author would still be retyping, only to correct the library rather than to fill it in.
 *
 * So this compares against `DefineViewOptions` itself rather than restating `Record<never, never>`.
 * `state`'s first parameter is `InputAccessors<P, R>`, so with `DefineViewOptions`' own `P`/`R`
 * defaults in play it resolves to whatever that type calls the empty case. If the defaults change
 * on one of the two types and not the other, this stops compiling, which a literal
 * `Record<never, never>` on both sides would not catch.
 */
const inputAccessorDefaultsMatchDefineViewOptions: Equals<
  InputAccessors,
  Parameters<DefineViewOptions<unknown>['state']>[0]
> = true;

/** The same claim for `PropAccessors`, the other generic that needs a default. */
const propAccessorDefaultIsTheEmptyPropMap: Equals<
  PropAccessors,
  PropAccessors<Record<never, never>>
> = true;

describe('standalone `state` factories', () => {
  it('an annotated DefineViewHost/AriaDefaults factory drives a real element', async () => {
    const tag = freshTag();
    disclosureLog.disposed = 0;
    const emitted: { open: boolean }[] = [];
    defineView({
      tag,
      props: { label: 'Details' },
      events: { 'toggle-change': eventType<{ open: boolean }>() },
      cssStates: { open: false },
      state: createDisclosureState,
      template: (state) =>
        html`<button class="t" @click=${(): void => state.toggle()}>
          ${state.label()}:${String(state.open())}
        </button>`,
    });

    const el = document.createElement(tag);
    el.addEventListener('toggle-change', (event) => {
      emitted.push((event as CustomEvent<{ open: boolean }>).detail);
    });
    mountElement(el, { parent: document.body });

    // The ARIA defaults the standalone factory wrote through the imported `AriaDefaults`.
    expect(el.getAttribute('role')).toBe('group');
    expect(el.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.t')?.textContent?.replaceAll(/\s+/g, '')).toBe('Details:false');

    el.querySelector('.t')?.dispatchEvent(new Event('click', { bubbles: true }));
    expect(el.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.t')?.textContent?.replaceAll(/\s+/g, '')).toBe('Details:true');
    expect(emitted).toEqual([{ open: true }]);

    expect(disclosureLog.disposed).toBe(0);
    el.remove();
    await Promise.resolve(); // the terminal `addDisposer` teardown runs at end of microtask
    expect(disclosureLog.disposed).toBe(1);
  });

  it("the authoring types default their generics to `DefineViewOptions`' own", () => {
    // The compile-time claim is the two `Equals` consts above; this executes them so the assertion
    // is not a typecheck-only artifact vitest never runs, per this file's header.
    expect(inputAccessorDefaultsMatchDefineViewOptions).toBe(true);
    expect(propAccessorDefaultIsTheEmptyPropMap).toBe(true);
  });

  it('a factory with the bare DefineViewHost drives a real element', async () => {
    const tag = freshTag();
    counterLog.disposed = 0;
    defineView({
      tag,
      state: createCounterState,
      template: ({ count }) =>
        html`<button class="c" @click=${(): void => count.set(count() + 1)}>${count()}</button>`,
    });

    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.c')?.textContent?.trim()).toBe('0');

    el.querySelector('.c')?.dispatchEvent(new Event('click', { bubbles: true }));
    expect(el.querySelector('.c')?.textContent?.trim()).toBe('1');

    expect(counterLog.disposed).toBe(0);
    el.remove();
    await Promise.resolve(); // the terminal `addDisposer` teardown runs at end of microtask
    expect(counterLog.disposed).toBe(1);
  });
});
