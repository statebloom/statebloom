// Bidirectional URL codecs: the inverse of `match.ts`.
//
// `match.ts` answers "which route does this URL select, and with what params?". This module answers
// the other half: "given typed state, what URL expresses it?". Writing that half by hand, one
// `parse*` function and one `set*` function per query parameter, leaves nothing tying the two
// together, so the pair can drift apart silently and no test can state the invariant.
//
// The design follows Bonsai's `uri_parsing` (`project ~parse_exn ~unparse`): a field declares both
// directions at one call site. `UrlParam` is that unit: a search-param key, the Zod schema that
// decodes it, and the `encode` back to a raw string. `urlCodec` composes a record of them into an
// object codec whose `parse`/`serialize` are inverses by construction, which makes round-tripping a
// property a test can assert rather than a convention a reviewer must police.
//
// Three deliberate choices:
//
//   • Decoding is total. A URL is untrusted input: any key can hold anything, so `parse` must
//     never throw. Totality is expressed in the schema (`z.enum([...]).catch('list')`), not by a
//     second validation mechanism alongside Zod; Zod is this package's only validator
//     (`RouteObject.paramsSchema` uses it too).
//   • `encode` returning `null` means "omit the key". That is what makes a default value's
//     canonical URL the short one (`/tasks` rather than `/tasks?view=list`), and it is why
//     `parse` can report `hasCanonicalChanges`; the host may then replace the URL with its
//     canonical form.
//   • Foreign params survive. A codec owns its own keys and nothing else; every other query
//     parameter passes through `parse`/`serialize` untouched. Two codecs can therefore share one
//     URL (the app's project view does this: a dashboard codec and a task-list codec).
//
// `samples` (per field) exists for the URL sitemap: enumerating each field's representative
// values makes "every URL this codec can generate" a mechanical product rather than a
// hand-maintained list, so a route-shape change shows up as a snapshot diff.
//
// There is no versioning mechanism (Bonsai's `Versioned_parser`). The extension point is `parse`'s
// totality: an old key's value can be migrated forward inside a field's schema (`z.union([...])`
// with a transform) without any consumer noticing.
import { createPath } from './location.js';
import type { NavigateOptions, RouterNavigator } from './navigator.js';
import type { z } from 'zod';

/**
 * One search parameter: the smallest unit that declares both directions at a single call site.
 *
 * @typeParam T - The decoded type of this field in the codec's state.
 */
export interface UrlParam<T> {
  /**
   * Encode a decoded value back to its raw string form. Returning `null` omits the key entirely —
   * that is how a default value gets the short, canonical URL. A {@link multiple} field returns
   * the list of raw values to repeat under the key (`null` or `[]` omit it).
   */
  encode(value: T): string | readonly string[] | null;
  /** The search-param key this field owns. Nothing else in the query string is its business. */
  readonly key: string;
  /**
   * Opt in to a repeated key (`?status=open&status=closed`). The schema then receives every
   * raw value as a `string[]` (`[]` when the key is absent) instead of one `string | null`, and
   * `encode` returns the values to write back, in order. Without it a field is single-valued: it
   * reads the first occurrence. `canonicalize()`, and a `patch()` or `update()` that does not name
   * the field, leave a URL that repeats its key exactly as it is, so extra values are never silently
   * dropped. A patch that names the field, and `serialize()` and `href()`, replace all of its values.
   */
  readonly multiple?: boolean;
  /**
   * Representative values enumerated by {@link UrlCodec.enumerate} for the URL sitemap. Not a
   * validation surface — a free-text field lists one example, an enum lists its members. The first
   * one is also the decoded value of last resort for a schema that rejects both the raw value and
   * "absent", so a field whose schema rejects absent must list at least one.
   */
  readonly samples: readonly T[];
  /**
   * Decodes the raw value (`null` when the key is absent). Should be total: a URL is untrusted
   * input, so terminate the schema with `.catch(...)`. A schema that rejects a raw value decodes as
   * absent instead; one that also rejects absent (plain `z.string()` rejects `null`) decodes to
   * `samples[0]`, never to a `null` that is not a `T`.
   */
  readonly schema: z.ZodType<T>;
}

/** The result of decoding a query string: the typed state plus its canonical URL form. */
export interface ParsedUrlState<State> {
  /** The input with this codec's keys rewritten to canonical form; foreign keys untouched. */
  canonicalSearchParams: URLSearchParams;
  /** True when {@link canonicalSearchParams} differs from the input — the host may replace the URL. */
  hasCanonicalChanges: boolean;
  /** The decoded state. */
  state: State;
}

/** A record of {@link UrlParam}s, one per field of `State`. */
export type UrlParamsFor<State> = { readonly [K in keyof State]-?: UrlParam<State[K]> };

/** A bidirectional codec between a query string and typed state. */
export interface UrlCodec<State> {
  /** Run `state` through the field schemas, yielding its canonical (fixed-point) form. */
  canonicalize(state: State): State;
  /**
   * Every state this codec can express, as the product of its fields' `samples`. Feeds the URL
   * sitemap snapshot; the order is stable (field declaration order, samples in listed order).
   */
  enumerate(): State[];
  /**
   * Build an href for `pathname` carrying `state`, so callers never concatenate `?` by hand. Every key
   * of this codec in `base` is replaced, as by {@link serialize}.
   */
  href(pathname: string, state: State, base?: URLSearchParams | string): string;
  /** The search-param keys this codec owns. */
  readonly keys: readonly string[];
  /** Decode a query string. Total: never throws, whatever the URL holds. */
  parse(search: URLSearchParams | string): ParsedUrlState<State>;
  /**
   * `base` with the fields `patch` names replaced, every value of a repeated key included. The other
   * keys of this codec are canonicalized as by {@link parse}, which leaves a repeated single-valued
   * key alone; foreign params are preserved.
   */
  patch(patch: Partial<State>, base?: URLSearchParams | string): URLSearchParams;
  /**
   * Encode `state` into `base` (default: empty), preserving foreign params. A whole state names every
   * field, so all values of each of this codec's keys are replaced.
   */
  serialize(state: State, base?: URLSearchParams | string): URLSearchParams;
}

function toSearchParams(search: URLSearchParams | string | undefined): URLSearchParams {
  // Always a copy: neither `parse` nor `serialize` may mutate a caller's params object.
  return new URLSearchParams(search ?? '');
}

/**
 * Compose a record of {@link UrlParam}s into a bidirectional codec.
 *
 * `State` is inferred from the field record, but annotating it explicitly
 * (`urlCodec<MySearchState>({ ... })`) is preferred at a definition site: it makes the compiler
 * check the fields against the state interface the rest of the app consumes.
 */
export function urlCodec<State extends object>(fields: UrlParamsFor<State>): UrlCodec<State> {
  // One boundary cast: a mapped type cannot be iterated field-by-field without erasing each
  // field's own `T`. Everything below is key-driven and type-invariant, and the single cast back
  // to `State` at the end of `decode` is what re-establishes the contract.
  const entries = Object.entries(fields) as Array<[string & keyof State, UrlParam<unknown>]>;
  const keys = entries.map(([, param]) => param.key);

  const toList = (encoded: string | readonly string[] | null): readonly string[] =>
    encoded === null ? [] : typeof encoded === 'string' ? [encoded] : encoded;

  // What the schema is fed for a given encoded form: one `string | null`, or a `string[]`.
  const schemaInput = (
    param: UrlParam<unknown>,
    encoded: string | readonly string[] | null
  ): string | string[] | null => {
    if (param.multiple === true) return [...toList(encoded)];
    return typeof encoded === 'string' || encoded === null ? encoded : (encoded[0] ?? null);
  };

  // A single-valued key is written in place (`set` keeps its position in the query string); a
  // multi-valued one is replaced by its repeated entries.
  const writeKey = (
    params: URLSearchParams,
    param: UrlParam<unknown>,
    values: readonly string[]
  ): void => {
    if (param.multiple !== true) {
      if (values.length === 0) params.delete(param.key);
      else params.set(param.key, values[0]!);
      return;
    }
    params.delete(param.key);
    for (const value of values) params.append(param.key, value);
  };

  // A field whose schema rejects the raw value decodes as "absent", which every total
  // schema handles; one whose schema also rejects absent decodes to its first sample, so the result
  // is always a `T`. A field with neither has no value to decode to, so it fails at definition.
  for (const [field, param] of entries) {
    const absent = param.schema.safeParse(param.multiple === true ? [] : null);
    if (!absent.success && param.samples.length === 0) {
      throw new Error(
        `urlCodec field "${field}": its schema rejects an absent key and it lists no samples, so ` +
          'it has no value to decode to. Terminate the schema with .catch(...) or list a sample.'
      );
    }
  }

  const decodeValue = (param: UrlParam<unknown>, raw: string | string[] | null): unknown => {
    const result = param.schema.safeParse(raw);
    if (result.success) return result.data;
    const absent = param.schema.safeParse(param.multiple === true ? [] : null);
    return absent.success ? absent.data : param.samples[0];
  };

  const writeInto = (
    params: URLSearchParams,
    state: Partial<State>,
    named: typeof entries = entries
  ): void => {
    for (const [field, param] of named) {
      // Encode → decode → encode, so writing normalizes through the same schema reading does. A
      // value the schema would rewrite (an untrimmed string, a stale enum member) is written in
      // the form it will read back as; without this, `serialize` could emit a URL that is not a
      // fixed point of `parse` and the round-trip property would be false for one step.
      const raw = param.encode(decodeValue(param, schemaInput(param, param.encode(state[field]))));
      writeKey(params, param, toList(raw));
    }
  };

  const parse = (search: URLSearchParams | string): ParsedUrlState<State> => {
    const input = toSearchParams(search);
    const canonical = new URLSearchParams(input);
    const decoded: Partial<Record<keyof State, unknown>> = {};

    for (const [field, param] of entries) {
      const present = input.getAll(param.key);
      const multiple = param.multiple === true;
      const value = decodeValue(param, multiple ? present : (present[0] ?? null));
      decoded[field] = value;
      // A single-valued field cannot represent a repeated key, so it must not rewrite it.
      if (!multiple && present.length > 1) continue;
      const raw = toList(param.encode(value));
      if (raw.length === present.length && raw.every((v, i) => v === present[i])) continue;
      writeKey(canonical, param, raw);
    }

    return {
      canonicalSearchParams: canonical,
      hasCanonicalChanges: canonical.toString() !== input.toString(),
      state: decoded as State,
    };
  };

  const serialize = (state: State, base?: URLSearchParams | string): URLSearchParams => {
    const params = toSearchParams(base);
    writeInto(params, state);
    return params;
  };

  return {
    keys,
    parse,
    serialize,
    canonicalize: (state) => parse(serialize(state)).state,
    patch: (patch, base) => {
      const { canonicalSearchParams: params } = parse(base ?? '');
      const named = entries.filter(([field]) => Object.hasOwn(patch, field));
      writeInto(params, patch, named);
      return params;
    },
    href: (pathname, state, base) =>
      createPath({ pathname, search: serialize(state, base).toString() }),
    enumerate: () => {
      let states: Array<Partial<Record<keyof State, unknown>>> = [{}];
      for (const [field, param] of entries) {
        states = states.flatMap((partial) =>
          param.samples.map((sample) => ({ ...partial, [field]: sample }))
        );
      }
      return states as State[];
    },
  };
}

/** The navigator surface a bound codec needs — the full `RouterNavigator` satisfies it. */
export type UrlStateNavigator = Pick<RouterNavigator, 'getLocation' | 'navigate'>;

/**
 * A codec bound to a navigator: the whole URL-state surface a view controller needs, with no
 * `location.search` and no hand-built query string on its side of the boundary.
 */
export interface BoundUrlState<State> {
  /**
   * If the current URL is not canonical, replace it with its canonical form, keeping the history
   * entry's `state` and its scroll position, also one that is still being restored. Returns whether it navigated, so a caller can skip the render it would
   * otherwise duplicate.
   */
  canonicalize(): boolean;
  /** Decode the current location's query string. */
  read(): State;
  /**
   * Navigate to the current path with `patch` applied to the current query, as by
   * {@link UrlCodec.patch}: a repeated key it does not name keeps its values. With `replace: true`
   * the history entry keeps its `state`; a push (the default) makes a new entry whose `state` is
   * `null`.
   *
   * A replace keeps the scroll position and a push starts at the top (or at the current fragment);
   * `scroll` overrides either, with `'auto'` or `'preserve'` as in {@link NavigateOptions.scroll}.
   */
  update(patch: Partial<State>, options?: Pick<NavigateOptions, 'replace' | 'scroll'>): void;
}

/**
 * Bind a codec to a navigator. The pathname and hash of the current location are preserved; only
 * this codec's own keys are rewritten.
 */
export function bindUrlCodec<State>(
  codec: UrlCodec<State>,
  navigator: UrlStateNavigator
): BoundUrlState<State> {
  const navigateWith = (
    params: URLSearchParams,
    replace: boolean,
    scroll: NonNullable<NavigateOptions['scroll']>
  ): void => {
    const loc = navigator.getLocation();
    // A target starting with `//` names a host; behind `/.` the same pathname stays a path.
    const pathname = loc.pathname.startsWith('//') ? `/.${loc.pathname}` : loc.pathname;
    navigator.navigate(
      createPath({ pathname, search: params.toString(), hash: loc.hash }),
      // A replace rewrites the current entry, so its state goes with it; a push is a new entry.
      { replace, scroll, ...(replace && { state: loc.state }) }
    );
  };

  return {
    read: () => codec.parse(navigator.getLocation().search).state,
    update: (patch, options) => {
      const replace = options?.replace ?? false;
      navigateWith(
        codec.patch(patch, navigator.getLocation().search),
        replace,
        options?.scroll ?? (replace ? 'preserve' : 'auto')
      );
    },
    canonicalize: () => {
      const { canonicalSearchParams, hasCanonicalChanges } = codec.parse(
        navigator.getLocation().search
      );
      if (hasCanonicalChanges) navigateWith(canonicalSearchParams, true, 'preserve');
      return hasCanonicalChanges;
    },
  };
}
