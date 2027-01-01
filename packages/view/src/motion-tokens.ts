// The design-system motion tokens in the numeric form code needs, for the native `Element.animate`
// slides of the virtual list's re-rank and `@statebloom/ui`'s drawer. A leaf module with no imports.
// `/element` exports them, except the two of the settle at the end.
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

// How something the user lets go of settles into its place (#1164). Internal, with no CSS token: one element
// uses it, and it may still change after use on devices.
//
// The curve is a spring without a solver, sampled at 21 even steps and rounded to 3 places:
//
//   x(t) = 1 - e^(-zt) (cos(wt) + z/w sin(wt)),  z = 0.85,  w = sqrt(1 - z^2),  t from 0 to ln(1000) / z
//
// `z` is 1 minus the bounce, which is the most ADR-0049 allows, 0.15. It overshoots by 0.6%. At the end of the time the
// rest is a thousandth, so the last point is 1. `reorder-drag.property.test.ts` computes it again.

/** The length of {@link MOTION_EASE_SETTLE} in seconds. Half the way takes 76 ms, nine tenths 160. */
export const MOTION_DURATION_SETTLE = 0.4;
/** A spring that is let go at rest, as a CSS easing. */
export const MOTION_EASE_SETTLE =
  'linear(0, 0.066, 0.208, 0.373, 0.529, 0.663, 0.77, 0.85, 0.908, 0.948, 0.974, 0.99, 0.999, 1.004, 1.006, 1.006, 1.006, 1.005, 1.004, 1.003, 1)';
