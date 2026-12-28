// The colours of one theme (light, dark, …) from a brand's accent and neutral, so that every pair of
// pairs.mjs passes. What the brand gives is used as it is where it passes; else its lightness moves to the
// nearest value that does. The other values keep the lightness of the shipped theme, which is what carries
// the contrast, and take the brand's hue. Only a colour set by hand can fail.
//
// Names are those of the utility classes (`accent-strong`), and a colour is `[l, c, h]` inside sRGB.
import { contrastRatio, fitSrgb, fromHex, luminance, roundColour, toHex } from './colour.mjs';
import { PAIRS } from './pairs.mjs';

const toneNames = (tone) =>
  ['soft', 'soft-border', 'soft-text', 'strong', 'strong-hover', 'contrast'].map(
    (slot) => `${tone}-${slot}`
  );

/** What a neutral sets, in the order it is decided: each value is held against the ones before it. */
const STRUCTURE = [
  'app-bg',
  'surface',
  'surface-muted',
  'border',
  'border-strong',
  'border-control',
  'app-fg',
  'text-muted',
  'text-soft',
];

/** More chroma than this in a neutral would colour the page: greys of design systems stay below it. */
const NEUTRAL_CHROMA = 0.05;

/** The focus ring is `var(--sb-accent-strong)` unless a value is set for it. */
const PAIRS_OF_FOLLOWING_RING = PAIRS.filter(({ fg }) => fg !== 'focus-ring');

/** The luminances that are too close to `limits`, as open intervals. */
const tooClose = (limits) =>
  limits.map(({ colour, min }) => {
    const y = luminance(colour) + 0.05;
    return [y / min - 0.05, y * min - 0.05];
  });

const passes = (colour, limits) =>
  limits.every((limit) => contrastRatio(colour, limit.colour) >= limit.min);

/**
 * The colour nearest in lightness to `colour`, with its hue and as much of its chroma as sRGB has there,
 * that keeps every limit; `undefined` when no lightness does.
 */
function nearest(colour, limits) {
  if (passes(colour, limits)) return colour;
  const [lightness, chroma, hue] = colour;
  const at = (step) => fitSrgb([step / 1e4, chroma, hue]);
  const intervals = tooClose(limits);
  const found = [];
  for (const end of [0, 1]) {
    let bound = luminance(colour);
    for (let hit = true; hit;) {
      hit = intervals.find(([low, high]) => bound > low && bound < high);
      if (hit) bound = hit[end];
    }
    if (bound < 0 || bound > 1) continue;
    // Luminance grows with lightness: the two steps on either side of the bound.
    let below = 0;
    let above = 1e4;
    while (above - below > 1) {
      const middle = Math.floor((below + above) / 2);
      if (luminance(at(middle)) <= bound) below = middle;
      else above = middle;
    }
    const candidate = [below, above].map(at).find((one) => passes(one, limits));
    if (candidate !== undefined) found.push(candidate);
  }
  return found.toSorted((x, y) => Math.abs(x[0] - lightness) - Math.abs(y[0] - lightness))[0];
}

/** One derivation. The derived colours make no room for the hand-set ones in `ignored`. */
function derive({ accent, hand, neutral, shipped }, ignored) {
  const derived = new Set(
    [
      ...(neutral === undefined ? [] : [...STRUCTURE, ...toneNames('neutral')]),
      ...(accent === undefined ? [] : toneNames('accent')),
    ].filter((name) => !hand.has(name))
  );
  const colours = new Map([...shipped].filter(([name]) => !derived.has(name)));
  for (const [name, colour] of hand) colours.set(name, colour);
  const pairs = hand.has('focus-ring') ? PAIRS : PAIRS_OF_FOLLOWING_RING;

  /** What `name` has to stand apart from, among the colours that are decided. */
  const limitsOf = (name) =>
    pairs.flatMap(({ bg, fg, min }) => {
      const other = fg === name ? bg : bg === name ? fg : undefined;
      const colour = other === undefined || ignored.has(other) ? undefined : colours.get(other);
      return colour === undefined ? [] : [{ colour, min, other }];
    });

  /** Decides `name`: the nearest colour that passes. Where a value set by hand allows none, that one fails. */
  function decide(name, wanted) {
    if (!derived.has(name)) return;
    const limits = limitsOf(name);
    colours.set(
      name,
      nearest(wanted, limits) ??
        nearest(
          wanted,
          limits.filter(({ other }) => !hand.has(other))
        ) ??
        wanted
    );
  }

  /** The shipped colour of `name` with the hue of `brand` and its chroma times `scale`. */
  const tinted = (name, brand, scale) => {
    const [lightness, chroma] = shipped.get(name);
    return fitSrgb([lightness, Math.min(brand[1], chroma * scale), brand[2]]);
  };

  /** The six colours of a tone. `strong` is the fill the others belong to. */
  function decideTone(tone, brand, scale, strong) {
    for (const slot of ['soft', 'soft-border', 'soft-text']) {
      decide(`${tone}-${slot}`, tinted(`${tone}-${slot}`, brand, scale));
    }
    decide(`${tone}-strong`, strong);
    const fill = colours.get(`${tone}-strong`);

    const text = `${tone}-contrast`;
    if (derived.has(text)) {
      const own = tinted(text, brand, 1);
      const opposite = fitSrgb([own[0] > 0.5 ? 0.15 : 0.985, own[1], own[2]]);
      // Black or white reaches 4.5:1 on any colour.
      const candidates = [own, opposite, [1, 0, 0], [0, 0, 0]];
      const limits = limitsOf(text);
      const onFill = limits.filter(({ other }) => other === `${tone}-strong`);
      colours.set(
        text,
        candidates.find((one) => passes(one, limits)) ??
          candidates.find((one) => passes(one, onFill))
      );
    }

    // Hovered, the fill moves away from its text. At the end of the scale there is no room, and it moves
    // towards the text, by enough to see it.
    const step = Math.abs(
      shipped.get(`${tone}-strong-hover`)[0] - shipped.get(`${tone}-strong`)[0]
    );
    const [lightness, chroma, hue] = fill;
    const darker = colours.get(text)[0] > lightness;
    const away = darker ? lightness - step : lightness + step;
    let hovered = away;
    if (darker && away < 0.15) hovered = Math.max(0.25, lightness + 0.15);
    if (!darker && away > 1) hovered = lightness - 0.1;
    decide(`${tone}-strong-hover`, fitSrgb([hovered, chroma, hue]));
  }

  if (neutral !== undefined) {
    const brand = [neutral[0], Math.min(neutral[1], NEUTRAL_CHROMA), neutral[2]];
    // The edge of a control is a mid grey, as the neutral of a brand is.
    const scale = brand[1] / shipped.get('border-control')[1];
    for (const name of STRUCTURE) decide(name, tinted(name, brand, scale));
    decideTone('neutral', brand, scale, tinted('neutral-strong', brand, scale));
  }
  let missed = [];
  if (accent !== undefined) {
    const scale = accent[1] / shipped.get('accent-strong')[1];
    if (derived.has('accent-strong')) {
      missed = limitsOf('accent-strong')
        .map(({ colour, min, other }) => ({ min, other, ratio: contrastRatio(accent, colour) }))
        .filter(({ min, ratio }) => ratio < min);
    }
    decideTone('accent', accent, scale, accent);
  }

  return {
    changed: new Set([...derived, ...hand.keys()]),
    colours,
    missed,
    pairs: pairs.map((pair) => ({
      ...pair,
      ratio: contrastRatio(colours.get(pair.fg), colours.get(pair.bg)),
    })),
  };
}

/**
 * The colours of one theme.
 *
 * `shipped` and `hand` are `Map<name, colour>`: the theme of the package without `focus-ring`, and the
 * colours the file sets. `accent` and `neutral` are colours or `undefined`. Returns
 *   - `colours`: every colour of the theme;
 *   - `changed`: the names that `accent`, `neutral` and `hand` set;
 *   - `pairs`: every pair with its `ratio`. One that misses has a colour set by hand;
 *   - `missed`: the pairs the brand's own accent does not reach, where it had to change.
 */
export function deriveTheme(theme) {
  const { hand } = theme;
  const blamesNobody = ({ pairs }) =>
    pairs.some(({ bg, fg, min, ratio }) => ratio < min && !hand.has(fg) && !hand.has(bg));
  const result = derive(theme, new Set());
  if (!blamesNobody(result)) return result;
  // Making room for a hand-set colour pushed a derived one into another: that hand-set colour is at fault.
  for (const name of hand.keys()) {
    const without = derive(theme, new Set([name]));
    if (!blamesNobody(without)) return without;
  }
  return derive(theme, new Set(hand.keys()));
}

const failing = ({ pairs }, name) =>
  pairs.some(({ bg, fg, min, ratio }) => ratio < min && (fg === name || bg === name));

/**
 * For a `name` set by hand: the nearest colour of its hue, as a hex string, with which every pair of
 * `name` passes; `undefined` when there is none beside the other colours set by hand.
 */
function suggest(theme, result, name) {
  const wanted = theme.hand.get(name);
  const works = (hex) => {
    const colour = roundColour(fromHex(hex).colour);
    return !failing(deriveTheme({ ...theme, hand: new Map(theme.hand).set(name, colour) }), name);
  };
  const others = result.pairs.flatMap(({ bg, fg, min }) => {
    const other = fg === name ? bg : bg === name ? fg : undefined;
    return other === undefined ? [] : [{ colour: result.colours.get(other), min, other }];
  });
  // What is derived follows the new colour, so first only what is fixed counts.
  const fixed = others.filter(({ other }) => theme.hand.has(other) || !result.changed.has(other));
  for (const limits of [fixed, others]) {
    const colour = nearest(wanted, limits);
    if (colour === undefined) continue;
    // Eight bits per channel can miss by a hair: a little further the same way.
    const direction = Math.sign(colour[0] - wanted[0]) || (luminance(wanted) > 0.18 ? -1 : 1);
    for (let extra = 0; extra <= 40; extra++) {
      const lightness = colour[0] + direction * extra * 0.001;
      if (lightness < 0 || lightness > 1) break;
      const hex = toHex(fitSrgb([lightness, wanted[1], wanted[2]]));
      if (works(hex)) return hex;
    }
  }
  return undefined;
}

/** The pairs of `result` that miss, each with the hand-set `name` to change and the `nearest` colour for it. */
export function explainFailures(theme, result) {
  const suggestions = new Map();
  const suggestion = (name) => {
    if (!suggestions.has(name)) suggestions.set(name, suggest(theme, result, name));
    return suggestions.get(name);
  };
  return result.pairs
    .filter(({ min, ratio }) => ratio < min)
    .map((pair) => {
      const names = [pair.fg, pair.bg].filter((name) => theme.hand.has(name));
      const name = names.find((one) => suggestion(one) !== undefined) ?? names[0];
      return { ...pair, name, nearest: suggestion(name) };
    });
}
