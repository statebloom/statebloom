// Forced-colors and print policy for the shared `tone` axis (badge.ts/card.ts both key off the same
// 5-value `neutral | info | success | warning | destructive` set of the naming spine).
//
// The problem: every tone's default look is a `-soft`/`-soft-border`/`-soft-text` triplet, three
// author-chosen colors. Windows High Contrast / `forced-colors: active` replaces every author color
// wholesale (background-color, color, and non-system border-color values all resolve to the same
// handful of system colors), so all 5 tones collapse to one indistinguishable outline, and a sighted
// forced-colors user cannot tell a warning from a success.
//
// The fix: `border-style` and `text-decoration-line` are not color-adjusted by forced-colors (the UA
// spec only overrides color-bearing properties: background-color, color, border-color when it is not
// already a `SystemColor` keyword, box-shadow, outline-color). Five tones need five distinguishable
// combinations; `solid`/`dashed`/`dotted` alone give 3, so the 4th and 5th add `underline` (itself
// forced-colors-safe) as a second orthogonal signal, and the most severe tone (`destructive`) stacks a
// third (`font-bold`, also unaffected) so its border-only relative (`warning`) is not confusable with
// it under time pressure. `neutral` is the plain baseline (solid, no decoration): it is the "no
// particular status" tone in the un-forced palette too (badge.ts/card.ts's own comments), so it stays
// the least decorated tone here as well.
//
// Scoped to `forced-colors:` (Tailwind's built-in `@media (forced-colors: active)` variant), these
// rules add nothing to the normal-color rendering path. No `forced-color-adjust` anywhere in this
// module: nothing here needs to opt out of the user's palette, only to add channels that survive it.
export type ForcedColorsTone = 'destructive' | 'info' | 'neutral' | 'success' | 'warning';

// The same three channels under Tailwind's built-in `print:` variant. Print drops backgrounds by
// default and the border colors look alike in grayscale, so all 5 tones collapse the same way. Every
// `print:` class is a full literal string (Tailwind only emits CSS for literals it can scan; no
// runtime prefix concatenation). No `print-color-adjust` (it would override the user's ink choice)
// and no new `@custom-variant`; screen rendering is untouched since both prefixes are media-scoped.
export const TONE_FORCED_COLORS_CLASS: Record<ForcedColorsTone, string> = {
  neutral: 'sb:forced-colors:border-solid sb:print:border-solid',
  info: 'sb:forced-colors:border-solid sb:forced-colors:underline sb:print:border-solid sb:print:underline',
  success: 'sb:forced-colors:border-dashed sb:print:border-dashed',
  warning:
    'sb:forced-colors:border-dashed sb:forced-colors:underline sb:print:border-dashed sb:print:underline',
  destructive:
    'sb:forced-colors:border-dotted sb:forced-colors:underline sb:forced-colors:font-bold sb:print:border-dotted sb:print:underline sb:print:font-bold',
};
