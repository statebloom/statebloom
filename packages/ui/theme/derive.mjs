// The colours of one theme (light, dark, …) from a brand's accent and neutral, so that every pair of
// pairs.mjs passes. What the brand gives is used as it is where it passes; else its lightness moves to the
// nearest value that does. The other values keep the lightness of the shipped theme, which is what carries
// the contrast, and take the brand's hue. Only a colour set by hand can fail. In a high-contrast mode a derived
// colour goes for the higher `aim` of its pairs; a hand-set one still fails below `min` only.
//
// Names are those of the utility classes (`accent-strong`), and a colour is `[l, c, h]` inside sRGB.
import { contrastRatio, fitSrgb, fromHex, luminance, roundColour, toHex } from './colour.mjs';
import { PAIRS } from './pairs.mjs';

/** @typedef {import('./colour.mjs').Colour} Colour */
/** @typedef {(typeof PAIRS)[number]} Pair */
/** @typedef {{ colour: Colour, min: number }} Limit what a colour has to stand apart from, and by how much */
/** @typedef {Limit & { floor: number, other: string }} PairLimit */
/**
 * @typedef {object} ThemeInput see {@link deriveTheme}
 * @property {Colour | undefined} accent
 * @property {Map<string, Colour>} hand
 * @property {boolean} highContrast
 * @property {Colour | undefined} neutral
 * @property {Map<string, Colour>} shipped
 */
/**
 * @typedef {object} DerivedTheme see {@link deriveTheme}
 * @property {Set<string>} changed
 * @property {Map<string, Colour>} colours
 * @property {{ aim: number, other: string, ratio: number }[]} missed
 * @property {(Pair & { ratio: number })[]} pairs
 */

/**
 * The colour of `name`, which has one.
 *
 * @param {ReadonlyMap<string, Colour>} colours
 * @param {string} name
 */
function colourOf(colours, name) {
  const colour = colours.get(name);
  if (colour === undefined) throw new Error(`no color ${name}`);
  return colour;
}

/** @param {string} tone */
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

/**
 * The luminances that are too close to `limits`, as open intervals.
 *
 * @param {readonly Limit[]} limits
 */
const tooClose = (limits) =>
  limits.map(({ colour, min }) => {
    const y = luminance(colour) + 0.05;
    return [y / min - 0.05, y * min - 0.05];
  });

/**
 * @param {Colour} colour
 * @param {readonly Limit[]} limits
 */
const passes = (colour, limits) =>
  limits.every((limit) => contrastRatio(colour, limit.colour) >= limit.min);

/**
 * The colour nearest in lightness to `colour`, with its hue and as much of its chroma as sRGB has there,
 * that keeps every limit; `undefined` when no lightness does.
 *
 * @param {Colour} colour
 * @param {readonly Limit[]} limits
 * @returns {Colour | undefined}
 */
function nearest(colour, limits) {
  if (passes(colour, limits)) return colour;
  const [lightness, chroma, hue] = colour;
  /** @param {number} step */
  const at = (step) => fitSrgb([step / 1e4, chroma, hue]);
  const intervals = tooClose(limits);
  const found = [];
  for (const end of [0, 1]) {
    let bound = luminance(colour);
    for (;;) {
      const hit = intervals.find(([low, high]) => bound > low && bound < high);
      if (hit === undefined) break;
      bound = hit[end];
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

/**
 * The lightness of the hue of `colour` that comes nearest to every limit, as `{ colour, score }`, where a
 * score of 1 reaches them all; `undefined` when none keeps each limit's `floor`.
 *
 * @param {Colour} colour
 * @param {readonly PairLimit[]} limits
 */
function closest(colour, limits) {
  let best;
  for (let step = 0; step <= 200; step++) {
    const one = fitSrgb([step / 200, colour[1], colour[2]]);
    const ratios = limits.map((limit) => contrastRatio(one, limit.colour));
    if (ratios.some((ratio, i) => ratio < limits[i].floor)) continue;
    const score = Math.min(...ratios.map((ratio, i) => ratio / limits[i].min));
    if (best === undefined || score > best.score) best = { colour: one, score };
  }
  return best;
}

/**
 * One derivation. The derived colours make no room for the hand-set ones in `ignored`. With `raised` they go
 * for the `aim` of a pair and not only for its `min`.
 *
 * @param {ThemeInput} theme
 * @param {{ ignored?: ReadonlySet<string>, raised?: boolean }} [options]
 * @returns {DerivedTheme}
 */
function derive(
  { accent, hand, highContrast, neutral, shipped },
  { ignored = new Set(), raised = false } = {}
) {
  const derived = new Set(
    [
      ...(neutral === undefined ? [] : [...STRUCTURE, ...toneNames('neutral')]),
      ...(accent === undefined ? [] : toneNames('accent')),
    ].filter((name) => !hand.has(name))
  );
  const colours = new Map([...shipped].filter(([name]) => !derived.has(name)));
  for (const [name, colour] of hand) colours.set(name, colour);
  const pairs = hand.has('focus-ring') ? PAIRS : PAIRS_OF_FOLLOWING_RING;

  /**
   * What `name` has to stand apart from, among the colours that are decided. `min` is what it goes for.
   *
   * @param {string} name
   * @returns {PairLimit[]}
   */
  const limitsOf = (name) =>
    pairs.flatMap(({ aim, bg, fg, min }) => {
      const other = fg === name ? bg : bg === name ? fg : undefined;
      if (other === undefined || ignored.has(other)) return [];
      const colour = colours.get(other);
      return colour === undefined ? [] : [{ colour, floor: min, min: raised ? aim : min, other }];
    });

  /**
   * Decides `name`: the nearest colour that passes one of the lists of limits, else the one that comes nearest
   * to the aims. Where a value set by hand allows neither, that one fails.
   *
   * @param {string} name
   * @param {Colour} wanted
   */
  function decide(name, wanted, choices = [limitsOf(name)]) {
    if (!derived.has(name)) return;
    /** @param {PairLimit[][]} lists */
    const pick = (lists) =>
      lists
        .map((limits) => nearest(wanted, limits))
        .filter((colour) => colour !== undefined)
        .toSorted((x, y) => Math.abs(x[0] - wanted[0]) - Math.abs(y[0] - wanted[0]))[0];
    const compromise = () =>
      choices
        .map((limits) => closest(wanted, limits))
        .filter((found) => found !== undefined)
        .toSorted((x, y) => y.score - x.score)[0]?.colour;
    const withoutHand = () =>
      pick(choices.map((limits) => limits.filter(({ other }) => !hand.has(other))));
    colours.set(name, pick(choices) ?? compromise() ?? withoutHand() ?? wanted);
  }

  /**
   * The shipped colour of `name` with the hue of `brand` and its chroma times `scale`.
   *
   * @param {string} name
   * @param {Colour} brand
   * @param {number} scale
   */
  const tinted = (name, brand, scale) => {
    const [lightness, chroma] = colourOf(shipped, name);
    return fitSrgb([lightness, Math.min(brand[1], chroma * scale), brand[2]]);
  };

  /**
   * The text a fill can have: with the shipped lightness, and with the opposite one.
   *
   * @param {string} tone
   * @param {Colour} brand
   */
  const textsOf = (tone, brand) => {
    const own = tinted(`${tone}-contrast`, brand, 1);
    return [own, fitSrgb([own[0] > 0.5 ? 0.15 : 0.985, own[1], own[2]])];
  };

  /**
   * The lists of limits a fill can go by. Black or white reaches 4.5:1 on any colour but not 7:1, so with
   * `raised` the fill has to leave room for one of its texts.
   *
   * @param {string} tone
   * @param {Colour} brand
   */
  function fillChoices(tone, brand) {
    const limits = limitsOf(`${tone}-strong`);
    const text = `${tone}-contrast`;
    if (!raised || !derived.has(text)) return [limits];
    const { aim } = /** @type {Pair} */ (
      pairs.find(({ bg, fg }) => fg === text && bg === `${tone}-strong`)
    );
    return textsOf(tone, brand).map((colour) => [
      ...limits,
      { colour, floor: 1, min: aim, other: text },
    ]);
  }

  /**
   * The six colours of a tone. `strong` is the fill the others belong to.
   *
   * @param {string} tone
   * @param {Colour} brand
   * @param {number} scale
   * @param {Colour} strong
   */
  function decideTone(tone, brand, scale, strong) {
    for (const slot of ['soft', 'soft-border', 'soft-text']) {
      decide(`${tone}-${slot}`, tinted(`${tone}-${slot}`, brand, scale));
    }
    decide(`${tone}-strong`, strong, fillChoices(tone, brand));
    const fill = colourOf(colours, `${tone}-strong`);

    const text = `${tone}-contrast`;
    if (derived.has(text)) {
      // Black or white reaches 4.5:1 on any colour.
      /** @type {Colour[]} */
      const candidates = [...textsOf(tone, brand), [1, 0, 0], [0, 0, 0]];
      const limits = limitsOf(text);
      const onFill = limits.filter(({ other }) => other === `${tone}-strong`);
      colours.set(
        text,
        candidates.find((one) => passes(one, limits)) ??
          candidates.find((one) => passes(one, onFill)) ??
          candidates.toSorted((x, y) => contrastRatio(y, fill) - contrastRatio(x, fill))[0]
      );
    }

    // Hovered, the fill moves away from its text. At the end of the scale there is no room, and it moves
    // towards the text, by enough to see it.
    const step = Math.abs(
      colourOf(shipped, `${tone}-strong-hover`)[0] - colourOf(shipped, `${tone}-strong`)[0]
    );
    const [lightness, chroma, hue] = fill;
    const darker = colourOf(colours, text)[0] > lightness;
    const away = darker ? lightness - step : lightness + step;
    let hovered = away;
    if (darker && away < 0.15) hovered = Math.max(0.25, lightness + 0.15);
    if (!darker && away > 1) hovered = lightness - 0.1;
    decide(`${tone}-strong-hover`, fitSrgb([hovered, chroma, hue]));
  }

  if (neutral !== undefined) {
    /** @type {Colour} */
    const brand = [neutral[0], Math.min(neutral[1], NEUTRAL_CHROMA), neutral[2]];
    // The edge of a control is a mid grey, as the neutral of a brand is.
    const scale = brand[1] / colourOf(shipped, 'border-control')[1];
    for (const name of STRUCTURE) decide(name, tinted(name, brand, scale));
    decideTone('neutral', brand, scale, tinted('neutral-strong', brand, scale));
  }
  /** @type {DerivedTheme['missed']} */
  let missed = [];
  if (accent !== undefined) {
    const scale = accent[1] / colourOf(shipped, 'accent-strong')[1];
    if (derived.has('accent-strong')) {
      const short = fillChoices('accent', accent).map((limits) =>
        limits
          .map(({ colour, min, other }) => ({
            aim: min,
            other,
            ratio: contrastRatio(accent, colour),
          }))
          .filter(({ aim, ratio }) => ratio < aim)
      );
      missed = short.toSorted((x, y) => x.length - y.length)[0];
    }
    decideTone('accent', accent, scale, accent);
  }

  return {
    changed: new Set([...derived, ...hand.keys()]),
    colours,
    missed,
    pairs: pairs.map((pair) => ({
      ...pair,
      aim: highContrast ? pair.aim : pair.min,
      ratio: contrastRatio(colourOf(colours, pair.fg), colourOf(colours, pair.bg)),
    })),
  };
}

/**
 * The colours of one theme.
 *
 * `shipped` and `hand` are `Map<name, colour>`: the theme of the package without `focus-ring`, and the
 * colours the file sets. `accent` and `neutral` are colours or `undefined`. `highContrast` is true for the two
 * modes in which derived colours go for the aims. Returns
 *   - `colours`: every colour of the theme;
 *   - `changed`: the names that `accent`, `neutral` and `hand` set;
 *   - `pairs`: every pair with its `ratio`, and the `aim` it has in this mode, which is `min` outside high
 *     contrast. A pair below `min` has a colour set by hand;
 *   - `missed`: the pairs the brand's own accent does not reach, where it had to change, each with the `aim` it missed.
 *
 * @param {ThemeInput} theme
 */
export function deriveTheme(theme) {
  const { hand } = theme;
  /** @param {DerivedTheme} result */
  const blamesNobody = ({ pairs }) =>
    pairs.some(({ bg, fg, min, ratio }) => ratio < min && !hand.has(fg) && !hand.has(bg));
  if (theme.highContrast) {
    const raised = derive(theme, { raised: true });
    if (raised.pairs.every(({ min, ratio }) => ratio >= min)) return raised;
    // A colour set by hand is in the way. It fails only if it misses the minimum without the aims too.
  }
  const result = derive(theme);
  if (!blamesNobody(result)) return result;
  // Making room for a hand-set colour pushed a derived one into another: that hand-set colour is at fault.
  for (const name of hand.keys()) {
    const without = derive(theme, { ignored: new Set([name]) });
    if (!blamesNobody(without)) return without;
  }
  return derive(theme, { ignored: new Set(hand.keys()) });
}

/**
 * @param {DerivedTheme} theme
 * @param {string} name
 */
const failing = ({ pairs }, name) =>
  pairs.some(({ bg, fg, min, ratio }) => ratio < min && (fg === name || bg === name));

/**
 * For a `name` set by hand: the nearest colour of its hue, as a hex string, with which every pair of
 * `name` passes; `undefined` when there is none beside the other colours set by hand.
 *
 * @param {ThemeInput} theme
 * @param {DerivedTheme} result
 * @param {string} name
 */
function suggest(theme, result, name) {
  const wanted = colourOf(theme.hand, name);
  /** @param {string} hex */
  const works = (hex) => {
    const read = fromHex(hex);
    if (read === undefined) return false;
    const colour = roundColour(read.colour);
    return !failing(deriveTheme({ ...theme, hand: new Map(theme.hand).set(name, colour) }), name);
  };
  const others = result.pairs.flatMap(({ bg, fg, min }) => {
    const other = fg === name ? bg : bg === name ? fg : undefined;
    return other === undefined ? [] : [{ colour: colourOf(result.colours, other), min, other }];
  });
  // What is derived follows the new colour, so first only what is fixed counts.
  const fixed = others.filter(({ other }) => theme.hand.has(other) || !result.changed.has(other));
  for (const limits of [fixed, others]) {
    const colour = nearest(wanted, limits);
    if (colour === undefined) continue;
    // What is derived from this colour can then miss by a hair: a little further the same way.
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

/**
 * The pairs of `result` that miss, each with the hand-set `name` to change and the `nearest` colour for it.
 *
 * @param {ThemeInput} theme
 * @param {DerivedTheme} result
 */
export function explainFailures(theme, result) {
  const suggestions = new Map();
  /** @param {string} name */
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
