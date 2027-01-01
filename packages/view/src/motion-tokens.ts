// The design-system motion tokens in the numeric form code needs, for the native `Element.animate`
// slides of the virtual list's re-rank and `@statebloom/ui`'s drawer. A leaf module with no imports.
// `/element` exports them.
//
// Timing defaults match `@statebloom/ui`'s motion tokens (`--transition-duration-fast: 120ms`,
// `--transition-duration-base: 200ms`, `--transition-duration-slow: 300ms`, `--ease-standard:
// cubic-bezier(0.4, 0, 0.2, 1)`, the theme keys behind `duration-fast`/`-base`/`-slow` and
// `ease-standard`) as seconds and a bezier tuple. `@statebloom/view` cannot read a
// consumer's CSS custom properties at runtime, so the values are duplicated here as numbers on
// purpose: this layer follows the token scale rather than defining a competing one. The CSS tokens
// remain the source of truth for hand-written CSS; these are their programmatic counterparts, and
// `packages/ui/tokens.node.test.ts` fails when the two disagree.

/** `--transition-duration-fast` (120ms) in seconds. */
export const MOTION_DURATION_FAST = 0.12;
/** `--transition-duration-base` (200ms) in seconds; the default transition duration. */
export const MOTION_DURATION_BASE = 0.2;
/** `--transition-duration-slow` (300ms) in seconds. */
export const MOTION_DURATION_SLOW = 0.3;
/** `--ease-standard` (`cubic-bezier(0.4, 0, 0.2, 1)`) as a bezier tuple. */
export const MOTION_EASE_STANDARD: readonly [number, number, number, number] = [0.4, 0, 0.2, 1];
