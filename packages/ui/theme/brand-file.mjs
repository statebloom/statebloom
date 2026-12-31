// Reads the tokens of a brand from a design tool's file: DTCG 2025.10 with nested groups and aliases, and
// the hex strings of older exports. The file is untrusted text that ends up in a stylesheet, so a value is
// parsed into numbers or names and never copied. Only the tokens the command uses are read: a form it does
// not know elsewhere in the file is no error.
//
// Figma's own export (Variables view, Export modes) is known from Figma's documentation only, which shows
// the format for its import: https://help.figma.com/hc/en-us/articles/15343816063383-Modes-for-variables
// No exported file was available to test with.
import {
  fitSrgb,
  fromDisplayP3,
  fromHex,
  fromSrgb,
  inSrgb,
  roundColour,
  toHex,
} from './colour.mjs';
import { THEMES_EXTENSION } from './tokens.mjs';

/** A problem in the file or the options, written for the person who runs the command. */
export class ThemeInputError extends Error {}

/** @param {unknown} error what `catch` got */
export const messageOf = (error) => (error instanceof Error ? error.message : String(error));

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const ALIAS = /^\{([^{}]+)\}$/;

/** The token path of a JSON Pointer (`#/color/brand` or `#/color/brand/$value`). */
const pointerPath = (pointer) =>
  /^#\/(.+?)(?:\/\$value)?$/
    .exec(pointer)?.[1]
    .split('/')
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'))
    .join('.');

/** A token of older plugins: `value` and `type` without the `$`. */
const isUnprefixed = (node) =>
  Object.hasOwn(node, 'value') && !(isObject(node.value) && Object.hasOwn(node.value, '$value'));

/** Every token of the file as `Map<path, { node, type }>`; the type can come from a group. */
function collectTokens(root) {
  const tokens = new Map();
  const visit = (node, path, inherited) => {
    const type = node.$type ?? inherited;
    const isToken =
      ['$value', '$ref'].some((key) => Object.hasOwn(node, key)) || isUnprefixed(node);
    if (isToken && path.length > 0) {
      tokens.set(path.join('.'), { node, type });
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      // `$root` is DTCG's one token whose name starts with `$`.
      if (isObject(child) && (!key.startsWith('$') || key === '$root')) {
        visit(child, [...path, key], type);
      }
    }
  };
  visit(root, [], undefined);
  return tokens;
}

/** Channels as numbers; DTCG's `none` is 0. */
function channels(value, limits, path) {
  const { components } = value;
  const numbers = Array.isArray(components)
    ? components.map((component) => (component === 'none' ? 0 : component))
    : [];
  const valid =
    numbers.length === 3 &&
    numbers.every(
      (n, i) => Number.isFinite(n) && n >= limits[i][0] - 1e-3 && n <= limits[i][1] + 1e-3
    );
  if (!valid) {
    throw new ThemeInputError(
      `${path}: components must be three numbers, ${limits.map(([low, high]) => `${low} to ${high}`).join(', ')}.`
    );
  }
  return numbers.map((n, i) => Math.min(limits[i][1], Math.max(limits[i][0], n)));
}

const UNIT = [0, 1];
const COLOUR_SPACES = {
  'display-p3': { limits: [UNIT, UNIT, UNIT], toOklch: fromDisplayP3 },
  // CSS puts no limit on chroma; no display shows more than 0.5.
  oklch: { limits: [UNIT, [0, 0.5], [0, 360]], toOklch: (components) => components },
  srgb: { limits: [UNIT, UNIT, UNIT], toOklch: fromSrgb },
};

/**
 * A colour value as `{ colour, alpha, source, fitted }`: `colour` is inside sRGB, `source` is how the file
 * has it, and `fitted` says that it was outside sRGB. Contrast is computed in sRGB, so nothing else is written.
 */
function parseColour(value, path) {
  let read;
  let source;
  if (typeof value === 'string') {
    read = fromHex(value);
    source = value;
  } else if (isObject(value) && Object.hasOwn(value, 'colorSpace')) {
    const space = Object.hasOwn(COLOUR_SPACES, value.colorSpace)
      ? COLOUR_SPACES[value.colorSpace]
      : undefined;
    if (space === undefined) {
      throw new ThemeInputError(
        `${path}: the color space ${JSON.stringify(value.colorSpace)} is not supported. Export it as srgb, display-p3 or oklch, or write it as a hex string.`
      );
    }
    const alpha = value.alpha ?? 1;
    if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
      throw new ThemeInputError(`${path}: alpha must be a number from 0 to 1.`);
    }
    const components = channels(value, space.limits, path);
    read = { alpha, colour: space.toOklch(components) };
    if (value.colorSpace !== 'srgb') source = `${value.colorSpace} ${components.join(' ')}`;
  }
  if (read === undefined) {
    throw new ThemeInputError(
      `${path}: ${JSON.stringify(value)} is not a color this command reads. Write a hex string such as "#0f766e", or a DTCG color with colorSpace and components.`
    );
  }
  const fitted = !inSrgb(read.colour);
  const colour = fitted ? fitSrgb(read.colour) : roundColour(read.colour);
  return { alpha: read.alpha, colour, fitted, source: source ?? toHex(colour) };
}

/** A length as `{ value, unit }` in px or rem: a DTCG dimension, `8px`, or Figma's number without a unit. */
export function parseLength(value, path) {
  let length = value;
  if (typeof value === 'number') length = { unit: 'px', value };
  if (typeof value === 'string') {
    const [, digits, unit] = /^(\d+(?:\.\d+)?|\.\d+)(px|rem)?$/.exec(value.trim()) ?? [];
    if (unit !== undefined || Number(digits) === 0) {
      length = { unit: unit ?? 'px', value: Number(digits) };
    }
  }
  const valid =
    isObject(length) &&
    (length.unit === 'px' || length.unit === 'rem') &&
    Number.isFinite(length.value) &&
    length.value >= 0;
  if (!valid) {
    throw new ThemeInputError(
      `${path}: ${JSON.stringify(value)} is not a length this command reads. Write a positive length in px or rem, such as 8px.`
    );
  }
  return { unit: length.unit, value: length.value };
}

/** Font names as a list: a DTCG name or list of names, or names with commas between them as CSS has them. */
export function parseFonts(value, path) {
  const names =
    typeof value === 'string'
      ? value.split(',').map((name) => name.trim().replace(/^(["'])(.*)\1$/, '$2'))
      : value;
  const valid =
    Array.isArray(names) &&
    names.length > 0 &&
    names.every((name) => typeof name === 'string' && /\S/.test(name) && !/\p{C}/u.test(name));
  if (!valid) {
    throw new ThemeInputError(
      `${path}: ${JSON.stringify(value)} is not a font name. Write one name, such as "Inter", or a list of names.`
    );
  }
  return names;
}

/**
 * One file of a brand. `label` names it in messages. The getters throw a {@link ThemeInputError} that names
 * the token. `mode` is a theme name: a value under `$extensions["app.statebloom.themes"]`, as `tokens.json`
 * has them, goes before `$value`.
 */
export function readBrandFile(text, label) {
  let root;
  try {
    root = JSON.parse(text);
  } catch (error) {
    throw new ThemeInputError(`${label} is not valid JSON: ${messageOf(error)}`);
  }
  if (!isObject(root)) throw new ThemeInputError(`${label}: the file must hold a JSON object.`);
  const tokens = collectTokens(root);

  /** `{ value, type }` of a token, aliases followed. */
  function resolve(path, mode, from = []) {
    const at = `${label}: ${from[0] ?? path}`;
    if (from.includes(path)) {
      throw new ThemeInputError(
        `${at}: the aliases go in a circle, ${[...from, path].join(' → ')}.`
      );
    }
    const token = tokens.get(path);
    if (token === undefined) {
      if (from.length > 0) {
        throw new ThemeInputError(
          `${at}: its alias points at ${path}, which is not in this file. Put both in one file, or give the token a value of its own.`
        );
      }
      const known = [...tokens.keys()];
      const some = known.slice(0, 8).join(', ');
      throw new ThemeInputError(
        `${label} has no token ${path}. ${known.length === 0 ? 'It has no tokens at all.' : `It has ${some}${known.length > 8 ? ` and ${known.length - 8} more` : ''}.`}`
      );
    }
    const { node, type } = token;
    if (!Object.hasOwn(node, '$value') && !Object.hasOwn(node, '$ref')) {
      throw new ThemeInputError(
        `${at}: this is the form of an older plugin, with value in place of $value. Export the file as DTCG, or rename value to $value and type to $type.`
      );
    }
    const value = node.$extensions?.[THEMES_EXTENSION]?.[mode] ?? node.$value;
    const pointer = Object.hasOwn(node, '$ref') ? node.$ref : value?.$ref;
    const target =
      pointer === undefined
        ? typeof value === 'string' && ALIAS.exec(value)?.[1]
        : typeof pointer === 'string' && pointerPath(pointer);
    if (pointer !== undefined && !target) {
      throw new ThemeInputError(
        `${at}: the reference ${JSON.stringify(pointer)} is not one to a token of this file. Write it as {group.token}.`
      );
    }
    if (!target) return { type, value };
    const found = resolve(target, mode, [...from, path]);
    return { alias: target, type: type ?? found.type, value: found.value };
  }

  function typed(path, mode, types, what) {
    const { type, value } = resolve(path, mode);
    if (type !== undefined && !types.includes(type)) {
      throw new ThemeInputError(
        `${label}: ${path}: this is a ${JSON.stringify(type)} token, not ${what}. Name another token.`
      );
    }
    return [value, `${label}: ${path}`];
  }

  return {
    has: (path) => tokens.has(path),
    /** Is there a group or token of this name at the top of the file? */
    hasTop: (name) => Object.hasOwn(root, name),
    label,
    paths: () => [...tokens.keys()],
    resolve,
    colour: (path, mode) => parseColour(...typed(path, mode, ['color'], 'a color')),
    fonts: (path) => parseFonts(...typed(path, 'light', ['fontFamily', 'string'], 'a font')),
    length: (path) => parseLength(...typed(path, 'light', ['dimension', 'number'], 'a length')),
  };
}
