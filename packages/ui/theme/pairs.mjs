// The colour pairs the components put together, with the WCAG 2 contrast each needs. One list for
// `statebloom-theme`, scripts/gen-ui-tokens.mjs and the contrast tests: a pair a component starts to
// use goes in here. The names are those of the utility classes, without `--sb-`.
import { contrastRatio } from './colour.mjs';

// `min` is WCAG 2 AA, which every pair keeps in every mode. `aim` is what the high-contrast modes are for:
// AAA for text, and the same step up for the rest. `statebloom-theme` derives colours that reach it there.
const TEXT = { aim: 7, min: 4.5 };
const NON_TEXT = { aim: 4.5, min: 3 };

/** The backgrounds of a page. Text, control edges and the focus ring are drawn on each. */
export const SURFACES = ['app-bg', 'surface', 'surface-muted'];

const TONES = ['accent', 'success', 'warning', 'danger', 'info', 'neutral'];

/** `{ fg, bg, min, aim }` for each pair. */
export const PAIRS = [
  // Body text, hints and labels, placeholders and outside-month days.
  ...['app-fg', 'text-muted', 'text-soft'].flatMap((fg) =>
    SURFACES.map((bg) => ({ fg, bg, ...TEXT }))
  ),
  // A checked radio card or checkbox card keeps its app-fg label on accent-soft.
  { fg: 'app-fg', bg: 'accent-soft', ...TEXT },
  // Badges, tinted cards, toasts, error panels, highlighted options and in-range days.
  ...TONES.map((tone) => ({ fg: `${tone}-soft-text`, bg: `${tone}-soft`, ...TEXT })),
  // Primary buttons, the checkbox mark and the selected day on a strong fill, at rest and hovered.
  ...TONES.flatMap((tone) =>
    [`${tone}-strong`, `${tone}-strong-hover`].map((bg) => ({
      fg: `${tone}-contrast`,
      bg,
      ...TEXT,
    }))
  ),
  // Ghost and outline buttons and field error messages put tone text straight on a surface.
  ...['accent', 'success', 'warning', 'danger', 'info'].flatMap((tone) =>
    SURFACES.map((bg) => ({ fg: `${tone}-soft-text`, bg, ...TEXT }))
  ),
  // Control boundaries, the focus indicator, checked and on fills, and the invalid border.
  ...['border-control', 'focus-ring', 'accent-strong', 'danger-strong'].flatMap((fg) =>
    SURFACES.map((bg) => ({ fg, bg, ...NON_TEXT }))
  ),
  // Every strong fill against surface-muted, the progress() track (SC 1.4.11). accent-strong and
  // danger-strong are covered above.
  ...['neutral', 'info', 'success', 'warning'].map((tone) => ({
    fg: `${tone}-strong`,
    bg: 'surface-muted',
    ...NON_TEXT,
  })),
];

/**
 * The pairs below their minimum, each with its `ratio`. `colour(name)` gives a colour as OKLCH.
 *
 * @param {(name: string) => import('./colour.mjs').Colour} colour
 */
export const shortfalls = (colour) =>
  PAIRS.map((pair) => ({ ...pair, ratio: contrastRatio(colour(pair.fg), colour(pair.bg)) })).filter(
    ({ min, ratio }) => ratio < min
  );
