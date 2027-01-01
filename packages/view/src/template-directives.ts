// Curated template directives for ordinary component authoring. lit-html stays an implementation
// detail (the README's external-contract section), and `html`/`svg`/`render`/`nothing`/`ifDefined`
// alone do not cover identity-keyed list rendering, a stable DOM reference without selector strings,
// or inline styles a strict CSP allows.
//
// Directive inventory:
//   | Directive                                       | Decision                                  |
//   |-------------------------------------------------|-------------------------------------------|
//   | `repeat`                                        | Curated as `keyedRepeat`, a wrapper       |
//   | `ref`/`createRef`                               | Curated, straight re-export               |
//   | `live`                                          | Curated, straight re-export in `index.ts` |
//   | `watch` (of Lit's signal packages)              | Owned, in `watch.ts`                      |
//   | `styleMap`                                      | Replaced by the owned `styleProperties`   |
//   | `classMap`                                      | Rejected: use `cx`                        |
//   | `cache`/`until`/`guard`/`when`/`choose`/`join`/ | Not curated                               |
//   | `async-append`/`async-replace`                  |                                           |
//
// Public-surface boundary: every export below, and `styleProperties`, is re-exported through
// `index.ts`'s barrel; app code never imports `lit-html`/`lit-html/directives/*` directly.
//   - A straight re-export is safe only for a directive that builds no nested template (`ref`,
//     `createRef`, `live`).
//   - `keyedRepeat` is this package's own function delegating to lit-html's `repeat` (through
//     `repeat.ts`, which removes the marker a removed row leaves), for the auto-batching reason
//     given at its definition below.
//   - `styleProperties` is this package's own element-position directive. lit-html's `styleMap`
//     writes its first render with `setAttribute('style', …)`, which `style-src 'self'` blocks; see
//     its definition in `style-properties.ts`.
//
// Design decisions and rejected alternatives for each directive: packages/view/DESIGN.md,
// `template-directives.ts`, and the README's "Curated template directives".
import type { TemplateResult } from 'lit-html';
// The package's own walk (handler batching and the script guard), exported from `render.ts` for this;
// see that export's doc comment for the mechanism.
import { processValue } from './render.js';
import { repeat } from './repeat.js';

/** The key function `keyedRepeat` requires: the same shape as lit-html's `repeat()`'s own `keyFn`
 * parameter, but not optional. `keyedRepeat` has no "no keyFn" overload (unlike lit-html's `repeat`,
 * which falls back to positional, non-keyed diffing when one is omitted), because omitting the key
 * defeats the point of a keyed directive. An author who wants positional list rendering has the
 * plain `` items.map(item => html`...`) `` idiom (auto-batched by `render()`'s own top-level walk; see
 * render.test.ts's "mapped sub-template" case), with no directive needed. */
export type KeyedRepeatKeyFn<T> = (item: T, index: number) => unknown;

/** The per-item template callback `keyedRepeat` invokes: the same shape as lit-html's `repeat()`'s
 * `template` parameter, narrowed to always return a real `TemplateResult` (never `unknown`), since
 * that return value is exactly what gets wrapped for auto-batching below (a non-template item result
 * has nothing to wrap and would defeat static authoring guarantees this directive exists to give). */
export type KeyedRepeatItemTemplate<T> = (item: T, index: number) => TemplateResult;

/**
 * The owned, auto-batching-safe replacement for lit-html's `repeat()`. Reorders and reuses DOM by
 * identity (`keyFn`) exactly as lit-html's own `repeat()` does (it delegates to it), and also keeps
 * this package's transactional-handler guarantee for every `@event=` binding inside each item's
 * template, which a raw re-export of `repeat` would silently break.
 *
 * Mechanism (checked against the lit-html@3.3.3 source, `directives/repeat.js`'s
 * `RepeatDirective._getValuesAndKeys`/`render`/`update`): `repeat()`'s third argument (the per-item
 * template callback), if handed the author's function, is invoked lazily, inside lit-html's own directive machinery, during the real
 * `litRender()` commit, strictly after `render()` (`render.ts`)'s own `processValue` walk over the
 * outer template has returned. The walk does not see these items: a callback argument is opaque to
 * it, so a template built inside the callback is never reached. An `items.map`-style callback handed
 * straight to lit-html's `repeat()` would therefore have every `@click=`-position plain function
 * committed unwrapped, running outside `batch()`, for exactly the items most likely to have many
 * handlers (list rows).
 *
 * So this function does not hand the author's `itemTemplate` to lit-html's `repeat()` directly. It
 * wraps it in a thin closure that calls `itemTemplate(item, index)` and then runs the same
 * `processValue` walk `render()` uses over the result, before returning it to lit-html's `repeat()`.
 * The same walk refuses a value that would run as script, so a row is guarded like any template.
 * Every `@event=` position inside the item's template (including a further-nested `` html`...` ``
 * inside it) is wrapped in a batched `{ handleEvent }` object exactly as it would be at the top
 * level, so a `@click` handler on a `keyedRepeat`-rendered row runs inside `batch()` like every
 * other handler in this package.
 *
 * `host` threads through to `processValue` the same way `render()`'s own `options.host` does (for
 * the `this` of the batched handlers). It is optional: `defineView`'s `commitRender` calls `render(template, this)` with no `options`. Pass
 * it only when the outer `render(...)` call this `keyedRepeat` is nested inside also passes one, to
 * keep `this`-binding consistent between handlers inside and outside the repeated list.
 */
export function keyedRepeat<T>(
  items: Iterable<T>,
  keyFn: KeyedRepeatKeyFn<T>,
  itemTemplate: KeyedRepeatItemTemplate<T>,
  host?: unknown
): unknown {
  // Item templates run now, inside `template()`: one that throws throws from `template()`, and the
  // render effect tracks their signal reads directly. Lit's callback only picks the precomputed
  // entry. `items` is iterated once.
  const list = Array.from(items);
  const built = list.map((item, index) => processValue(itemTemplate(item, index), host));
  return repeat(list, keyFn, (_item, index) => built[index]);
}

/**
 * Obtain a stable DOM reference for routine cases without selector-string plumbing
 * (`el.querySelector('.thing')` re-run on every read, and liable to break silently on a class-name
 * rename). Straight re-export of lit-html's `ref`/`createRef`, which is safe as-is: an `ElementPart`
 * directive that calls a callback or sets `.value` on commit/disconnect, with no nested template
 * construction and nothing for the batching walk to reach into. Routed through this package's own
 * barrel (`index.ts`), never imported from `lit-html/directives/ref.js` in app code, keeping
 * lit-html an implementation detail the same way `ifDefined` does for `if-defined.js`.
 *
 * ```ts
 * const inputRef = createRef<HTMLInputElement>();
 * template: () => html`<input ${ref(inputRef)} />`
 * // later, e.g. in a controller's hostUpdated: inputRef.value?.focus();
 * ```
 *
 * Re-exported directly (not re-typed through a wrapper) so `createRef<T>()`'s generic + `ref`'s
 * `Ref<T> | ((el) => void)` overloads stay exactly as precise as lit-html's own; a hand-written
 * wrapper signature here would either lose that precision or need a cast at this boundary.
 */
export { createRef, ref, type Ref, type RefOrCallback } from 'lit-html/directives/ref.js';
