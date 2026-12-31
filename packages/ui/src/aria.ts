// Shared aria-composition helpers. Chaining several description sources into one aria-describedby
// is a small, testable function here rather than a nested ternary in each primitive; the text-entry
// primitives (`input.ts`, `textarea.ts`, `otp-input.ts`, `date-picker.ts`) all compose through it.
//
// It follows the ordering convention of `packages/view/src/forms/field.ts`'s `fieldA11y()` (help id
// before error id) as a convention, not a hard dependency, since `field()`'s helper is bundled with
// its own id-naming/`aria-invalid` opinions that do not fit every primitive's shape 1:1.

/**
 * Compose an `aria-describedby` value from an ordered list of candidate ids, some of which may be
 * absent (`undefined` or `''`). Filters out absent entries and joins the rest with a single space,
 * **preserving the caller's order** — callers decide which source is more urgent to announce first;
 * this helper only removes gaps, it never reorders.
 *
 * Returns `undefined` (never `''`) when no candidate survives, so a caller can safely write
 * `aria-describedby=${composeDescribedBy(...) ?? nothing}` and get the attribute **omitted entirely**
 * rather than emitted as an empty string — `aria-describedby=""` is itself an accessibility bug
 * (assistive tech treats it as pointing at nothing, distinct from "no description" for some tools).
 */
export function composeDescribedBy(...ids: ReadonlyArray<string | undefined>): string | undefined {
  const present = ids.filter((id): id is string => id !== undefined && id !== '');
  return present.length > 0 ? present.join(' ') : undefined;
}
