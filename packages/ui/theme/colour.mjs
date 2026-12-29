// The colour arithmetic of the package's tokens: `statebloom-theme`, scripts/gen-ui-tokens.mjs and the
// contrast tests all use this one conversion. A colour is `[l, c, h]` in OKLCH unless a name says else.

/** @typedef {[lightness: number, chroma: number, hue: number]} Colour */
/** @typedef {[red: number, green: number, blue: number]} Channels */

/** How far a linear channel may leave 0..1 and still count as sRGB: rounding, not colour. */
const GAMUT_TOLERANCE = 1e-4;

/** Below this chroma a colour is grey and its hue is rounding noise. */
const GREY_CHROMA = 1e-4;

/**
 * OKLCH to linear sRGB, through OKLab with Björn Ottosson's published matrices.
 *
 * @param {Readonly<Colour>} colour
 * @returns {Channels}
 */
export function linearSrgb([l, c, h]) {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
}

/**
 * Linear sRGB to OKLCH, the inverse of {@link linearSrgb}. A channel may be outside 0..1.
 *
 * @param {Channels} channels
 * @returns {Colour}
 */
function fromLinearSrgb([r, g, b]) {
  const long = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const medium = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const short = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const l = 0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short;
  const a = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short;
  const y = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short;
  const c = Math.hypot(a, y);
  return c < GREY_CHROMA ? [l, 0, 0] : [l, c, ((Math.atan2(y, a) * 180) / Math.PI + 360) % 360];
}

// sRGB and Display P3 have the same transfer curve.
/** @param {number} channel */
const toLinear = (channel) =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
/** @param {number} channel */
const toGamma = (channel) =>
  channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;

/**
 * sRGB channels from 0 to 1 as OKLCH.
 *
 * @param {Channels} channels
 */
export const fromSrgb = ([r, g, b]) => fromLinearSrgb([toLinear(r), toLinear(g), toLinear(b)]);

/**
 * Display P3 channels from 0 to 1 as OKLCH. The result can be outside sRGB.
 *
 * @param {Channels} channels
 */
export function fromDisplayP3(channels) {
  const [r, g, b] = channels.map(toLinear);
  return fromLinearSrgb([
    1.2249401763 * r - 0.2249401763 * g,
    -0.0420569547 * r + 1.0420569547 * g,
    -0.0196375546 * r - 0.0786360456 * g + 1.0982736001 * b,
  ]);
}

/** @param {Readonly<Colour>} colour */
export const inSrgb = (colour) =>
  linearSrgb(colour).every(
    (channel) => channel >= -GAMUT_TOLERANCE && channel <= 1 + GAMUT_TOLERANCE
  );

/**
 * @param {number} n
 * @param {number} places
 */
const round = (n, places) => Math.round(n * 10 ** places) / 10 ** places;

/**
 * The precision tokens are written with: 4 places for lightness and chroma, 2 for the hue.
 *
 * @param {Readonly<Colour>} colour
 * @returns {Colour}
 */
export const roundColour = ([l, c, h]) => [round(l, 4), round(c, 4), round(h, 2)];

/**
 * The colour inside sRGB with the same lightness and hue and the most chroma, up to its own.
 *
 * @param {Readonly<Colour>} colour
 * @returns {Colour}
 */
export function fitSrgb(colour) {
  const [l, c, h] = roundColour(colour);
  if (inSrgb([l, c, h])) return [l, c, h];
  // In steps of the precision a token is written with, so the result needs no rounding.
  let inside = 0;
  let outside = Math.round(c * 1e4);
  while (outside - inside > 1) {
    const middle = Math.floor((inside + outside) / 2);
    if (inSrgb([l, middle / 1e4, h])) inside = middle;
    else outside = middle;
  }
  return [l, inside / 1e4, h];
}

/**
 * The sRGB channels from 0 to 255 a colour is drawn with; one outside sRGB is clipped.
 *
 * @param {Readonly<Colour>} colour
 */
const toBytes = (colour) =>
  linearSrgb(colour).map((channel) => Math.round(toGamma(Math.min(1, Math.max(0, channel))) * 255));

/**
 * `#rrggbb`; a channel outside sRGB is clipped, as it is drawn.
 *
 * @param {Readonly<Colour>} colour
 */
export const toHex = (colour) =>
  `#${toBytes(colour)
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')}`;

/**
 * `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` as `{ colour, alpha }`; `undefined` for other text.
 *
 * @param {string} text
 */
export function fromHex(text) {
  const digits = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(text)?.[1];
  if (digits === undefined) return undefined;
  const pairs =
    digits.length < 6 ? [...digits].map((digit) => digit + digit) : (digits.match(/../g) ?? []);
  const [r, g, b, alpha = 1] = pairs.map((pair) => Number.parseInt(pair, 16) / 255);
  return { alpha, colour: fromSrgb([r, g, b]) };
}

/**
 * WCAG 2 relative luminance of the pixel: with 8 bits per channel, as contrast checkers read it. The exact
 * colour can have a ratio just above a minimum that its pixel misses.
 *
 * @param {Readonly<Colour>} colour
 */
export function luminance(colour) {
  const [r, g, b] = toBytes(colour).map((channel) => toLinear(channel / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG 2 contrast ratio of two colours.
 *
 * @param {Readonly<Colour>} x
 * @param {Readonly<Colour>} y
 */
export function contrastRatio(x, y) {
  const [lighter, darker] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (lighter + 0.05) / (darker + 0.05);
}
