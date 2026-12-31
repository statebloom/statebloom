// Writing direction.
//
// The single place StateBloom resolves "is this control in a right-to-left document?". StateBloom's
// RTL posture (logical CSS properties for layout, direction-aware keyboard handling for the
// horizontal axis only) is documented in `guides/design-system-authoring.md` §5j; this
// module is the behavioral half of it.
//
// Why computed style first, attribute second:
//
// 1. `getComputedStyle(el).direction` is the only authority that matches what the user sees. `dir`
//    inherits, so a control inside `<html dir="rtl">` has no `dir` of its own, and reading
//    `element.getAttribute('dir')` would report LTR for the most common real-world setup. Computed
//    style also picks up a direction set purely in CSS (`.rtl-pane { direction: rtl }`), which no
//    attribute walk can see, and resolves `dir="auto"` against the actual content.
//
// 2. The `[dir]` ancestor walk is a fallback, not the primary path, and exists for one reason:
//    jsdom does not model inherited `direction`. In jsdom, `getComputedStyle(child).direction` is
//    `''` when the direction comes from an ancestor, so a computed-style-only implementation would
//    pass in Chrome and resolve every jsdom unit test to `'ltr'`, making the direction-aware
//    keyboard tests unable to fail. The walk uses `closest('[dir]')` so a nested `dir="ltr"` island
//    inside an RTL document still resolves LTR.
//
// Placed in `packages/view` (not `packages/ui`) for the same dependency-direction reason as
// `visually-hidden.ts`: `@statebloom/ui` depends on `@statebloom/view`, never the reverse, and both
// layers need this.

/** A resolved writing direction. Deliberately closed: `'auto'` is an *input* value, never a result. */
export type TextDirection = 'ltr' | 'rtl';

/** `getComputedStyle` guarded for a detached element / a non-DOM host, returning `''` when unusable. */
function readComputedDirection(element: Element): string {
  const view = element.ownerDocument?.defaultView;
  if (!view) return '';
  try {
    return view.getComputedStyle(element).direction ?? '';
  } catch {
    // A test double or an element in a document without a layout engine. Fall through to the walk.
    return '';
  }
}

/**
 * Resolve the writing direction in effect for `element`, defaulting to `'ltr'` for anything
 * unresolvable (no element, no direction anywhere, an unrecognised or `auto` attribute value).
 *
 * Read the module header before changing the resolution order: computed-style-first has a
 * documented rationale.
 */
export function resolveTextDirection(element: Element | null | undefined): TextDirection {
  if (!element) return 'ltr';
  const computed = readComputedDirection(element).trim().toLowerCase();
  if (computed === 'rtl' || computed === 'ltr') return computed;
  const nearest = element.closest?.('[dir]')?.getAttribute('dir')?.trim().toLowerCase();
  return nearest === 'rtl' ? 'rtl' : 'ltr';
}
