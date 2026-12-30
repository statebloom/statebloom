// The rich-property write the React, Vue and Svelte hosts share (scenarios 2, 3 and 6). The Solid
// and Angular hosts do not use it: both write a DOM property even before the tag is defined, so
// only their callback needs an element reference, and each host assigns that itself; see
// `solid-host.ts` and `angular-host.ts` for their measurements.
//
// Measured, not assumed. React 19.2.7, Vue 3.5.41 and Svelte 5.56.9 all deliver a plain object
// prop (`config`) onto an already-defined custom element as a DOM property, by reference, with no
// attribute and no stringification. All three then diverge on two points that matter here:
//
//  1. An `on*`-named prop is never a property. Each of the three intercepts it as an event
//     registration, and each derives a different event name from it:
//       React 19    `onCountChange` -> addEventListener('CountChange')
//       Svelte 5    `onCountChange` -> addEventListener('CountChange')
//       Vue 3       `onCountChange` -> addEventListener('count-change')
//     The element's `onCountChange` property is left at its declared default in all three, so the
//     callback silently never arrives. StateBloom's authoring contract names `onSearchChange`-style
//     callback-props as the component-API convention
// (`guides/runtime-authoring-contract.md` §2), so this collision is on the
//     path every adopter walks; it is the most consequential finding in this matrix.
//     Vue has a declarative way out (the `.prop` modifier, `'.onCountChange'`); React and Svelte
//     have none, so they use the element reference, which is what this module is.
//  2. Before the tag is defined, the instance carries none of `defineView`'s accessors, so all three
//     fall back to the attribute channel and a rich object would be stringified to
//     `[object Object]` and lost. Assigning directly plants an own data property instead, which is
//     the exact input `defineView`'s pre-upgrade capture-and-replay path is specified against
//     (ADR-0017, "Pre-upgrade property replay").
//
// Both cases are one-writer-safe: post-definition this writes only `onCountChange`, which no
// declarative binding is reaching; pre-definition the declarative binding is writing an attribute of
// the same name, never the property, so nothing here is a second writer of anything.
import type { FixtureConfig } from '../fixture/interop-fixture.js';

export interface HostOwnedProperties {
  readonly config: FixtureConfig;
  readonly count: number;
  readonly onCountChange: (value: number) => void;
}

export function assignHostOwnedProperties(
  element: HTMLElement,
  tag: string,
  properties: HostOwnedProperties
): void {
  Object.assign(element, { onCountChange: properties.onCountChange });
  if (customElements.get(tag) !== undefined) return;
  Object.assign(element, { config: properties.config, count: properties.count });
}

// ---------------------------------------------------------------------------------------------
// Which declared event name each host can subscribe to declaratively.
//
// The measurements above answer "how does a host write a rich property". This block answers the
// next question: a callback-prop that crosses a host boundary ships a declared `CustomEvent`
// alongside it, and the convention has to name one event name, so which name shapes can each host
// reach using only its own declarative syntax, with no element reference?
//
// Measured in the happy-dom leg against React 19.2.7 / Vue 3.5.41 / Svelte 5.56.9, with plain DOM
// as the control. The live values are `EventSubscriptionForm.reaches` on each host adapter, and
// `conformance-spec.ts`'s `event-name-shapes-3647` case pins every one of them, including every
// negative, so this table cannot drift from what the code asserts. Reproduce with `pnpm test`
// here, or `pnpm check:framework-interop-conformance` for the real-browser leg.
//
// The derivation rules:
//
//   React 19    strip `on`, addEventListener the verbatim remainder. Case preserved. No
//               uppercase-third-character rule, no restriction on hyphens or colons.
//   Svelte 5    identical rule, but a colon is Svelte's directive separator, so a namespaced name
//               cannot be written as an attribute at all (compile-time, not a silent miss).
//   Vue 3       two forms, deriving different names from the same string:
//                 `onXxx`   -> hyphenate(slice(2))  — lowercased, hyphen-separated
//                 `on:xxx`  -> slice(3), verbatim   — `parseName`'s `name[2] === ':'` branch
//               `isOn` requires a non-lowercase third character, so `oncount-change` is not
//               recognised as a listener at all.
//
// Reachability, by emitted name (`R` = reached, `—` = registered nothing, `✗` = cannot be written):
//
//   emitted name    plain DOM   React                Vue                        Svelte
//   count-change    R           R  `oncount-change`  R  `onCountChange`         R  `oncount-change`
//                                                    R  `on:count-change`
//   CountChange     R           R  `onCountChange`   R  `on:CountChange`        R  `onCountChange`
//   countchange     R           R  `oncountchange`   R  `onCountchange`         R  `oncountchange`
//   overlay:close   R           R  `onoverlay:close` R  `on:overlay:close`      ✗  directive syntax
//
//   And the one measured negative worth its own line:
//     Vue + `oncount-change`  -> registers nothing, emits no warning, and sets the handler's own
//     source text as an attribute: the element ends up carrying
//     `oncount-change="(event) => {...}"` in the DOM. It is the worst of the four outcomes (it
//     neither works nor says so), and it is the spelling a React or Svelte adopter would carry over.
//
// Recommended canonical shape: **kebab-case** (`count-change`, `value-change`).
//
// It is the only shape reachable from all four hosts. There is still no single binding string
// that works everywhere, and the convention has to say so: React and Svelte reach kebab as
// `oncount-change`, Vue as `@count-change`. There is no universal spelling, only a universal name.
//
// Why kebab rather than the alternatives, each of which is reachable from three of the four:
//   - `CountChange` (Pascal) is what React and Svelte derive from the `onCountChange` prop an
//     adopter would write by habit, which is the trap described above; naming it canonical would
//     bless the collision rather than resolve it. Vue reaches it only through the non-obvious
//     `on:CountChange`.
//   - `overlay:close` (namespaced) is unreachable from Svelte at all, the only hard exclusion in
//     the matrix. This is why `DialogElement` emits `dialog-close`: a Svelte adopter could not
//     subscribe to a namespaced name declaratively.
//   - `countchange` (flat) is reachable everywhere but unreadable past two words, and it collides
//     with the DOM's own all-lowercase event namespace.
//
// A separate Vue hazard, outside the matrix: two raw listener keys that resolve to the same event
// name on one element leave only the first in prop order registered, deterministically and with
// no warning (Vue's invoker cache is keyed by the parsed name, not the raw key). That is why the
// probe mounts one form at a time: measuring the whole row on one element reports
// `on:count-change -> nothing`, a false negative.
