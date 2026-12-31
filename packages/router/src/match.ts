import type { Dispose } from '@statebloom/view';
import type { z } from 'zod';
import { joinPaths } from './location.js';

/**
 * The `layout` function of a {@link RouteObject}: it renders into `container` and returns its
 * teardown together with the `outlet` element where the child route mounts.
 */
export type MountLayout = (container: HTMLElement) => { dispose: Dispose; outlet: HTMLElement };

/**
 * One entry of a route table: a `path` (or `index: true`), what to render (`mount` for a leaf, or
 * `layout` for a parent whose `children` mount into its outlet), an optional `paramsSchema` and
 * the host-owned `deps` keys. `TDepKey` is the union of dependency keys the host injects.
 */
export interface RouteObject<TDepKey extends string = string> {
  children?: RouteObject<TDepKey>[];
  /**
   * The host-injected dependency keys this route declares its `mount`/`layout` reads. This
   * package stays free of any consumer's concrete store/service names by making the key type a
   * parameter: `RouteObject` defaults `TDepKey` to `string`, and a host binds it to its own closed
   * union of injectable keys — e.g. `RouteObject<'authStore' | 'navigator'>` — so the closed set of
   * valid dep keys lives with the host's route table, never here.
   *
   * The intended pattern (the host owns it): a route co-locates its own requirements as
   * `deps: ['navigator', 'workspaceStore']` on the route object, and one generic binder in the host
   * reads this field to wrap the route's `mount`/`layout` with exactly those deps as the function's
   * second argument. A route with no `deps` (or an empty array) keeps its exact original function
   * reference (no wrapper). This engine itself never reads `deps` — it is inert metadata the host's
   * binder interprets; the matcher calls `route.mount`/`route.layout` unchanged.
   */
  deps?: readonly TDepKey[];
  index?: boolean;
  layout?: MountLayout; // owned layout parent; child mounts into the returned outlet
  /**
   * A leaf whose view is loaded on demand, typically `() => import('./settings-page.js')`, a module
   * that exports `mount`. {@link startRouter} waits for it before it mounts. Exclusive with `mount`.
   */
  lazy?: () => Promise<{ mount: (container: HTMLElement) => Dispose }>;
  mount?: (container: HTMLElement) => Dispose; // owned mount; mutually exclusive with `layout`
  /**
   * Optional runtime (Zod) validation for this route's params. Validated against the
   * cumulative params object matched so far at this route's level (this route's own newly
   * captured params merged on top of every ancestor's) — not just the params this level's own
   * `path` segment introduces. This is deliberately more permissive than "only my own params":
   * params accumulate across a branch's chain (see `matchBranch`), and a route's schema may
   * legitimately want to constrain a value an ancestor route captured (e.g. a nested route that
   * only makes sense for a subset of a parent's param values), not only the param it introduces
   * itself. A schema that only cares about its own field is unaffected — Zod object schemas
   * strip unrecognized keys by default, so passing extra accumulated params a schema doesn't
   * declare does not fail validation.
   *
   * A route with no `paramsSchema` matches on its path alone. A route with one that fails
   * validation makes `matchBranch` treat the whole branch as a non-match (returns `null`), so
   * `matchRoutes`'s ranked-branch loop falls through to the next branch. That is the same mechanism
   * as a routing miss, which resolves to the route table's catch-all `*` (not-found) route, so a
   * call site that treats "no match" as "fall through / do nothing" needs no change.
   */
  paramsSchema?: z.ZodType<Record<string, string>>;
  path?: string;
}

/**
 * One matched route in a branch, from {@link matchRoutes}: the route object, the params captured so
 * far (this route's and every ancestor's), the pathname matched through this route, and
 * `pathnameBase`, that pathname without a trailing `*` remainder.
 */
export interface RouteMatch<TDepKey extends string = string> {
  params: Readonly<Record<string, string>>;
  pathname: string;
  pathnameBase: string;
  route: RouteObject<TDepKey>;
}

// ── Type-level param-key extraction ────────────────────────────────────────
// Generic, app-agnostic utilities: given a route table's literal `path` strings (preserved via
// `as const satisfies RouteObject[]` at the call site — see a host's route table), derive the flat
// union of every `:name` / `*` segment anywhere in the tree. Consumers use this to type-check
// param-key access instead of stringly `Record<string, string>` lookups.

/** A single path segment (`:name` or `*`) → its param key, or `never` for static segments. */
type ParamNameFromSegment<Seg extends string> = Seg extends `:${infer Name}`
  ? Name
  : Seg extends '*'
    ? '*'
    : never;

/** The union of param keys found anywhere in a single route `path` string. */
export type ParamsFromPath<Path extends string> = Path extends `${infer Head}/${infer Rest}`
  ? ParamNameFromSegment<Head> | ParamsFromPath<Rest>
  : ParamNameFromSegment<Path>;

/** The union of param keys found anywhere in a route tree (recursing through `children`). */
export type RouteParamKeys<Routes extends readonly RouteObject[]> = Routes[number] extends infer R
  ? R extends { children?: infer C; path?: infer P }
    ?
        | (P extends string ? ParamsFromPath<P> : never)
        | (C extends readonly RouteObject[] ? RouteParamKeys<C> : never)
    : never
  : never;

interface RouteMeta<TDepKey extends string = string> {
  relativePath: string;
  route: RouteObject<TDepKey>;
}

interface CompiledPath {
  paramNames: string[];
  regex: RegExp;
}

interface RouteBranch<TDepKey extends string = string> {
  /** One compiled matcher per level, built once with the branch. */
  compiled: CompiledPath[];
  routesMeta: RouteMeta<TDepKey>[];
  score: number;
}

const PARAM = 3;
const STATIC = 10;
const SPLAT = -2;
const INDEX = 2;
const EMPTY = 1;

function computeScore(path: string, index: boolean): number {
  const segments = path.split('/');
  let score = segments.length;
  if (index) score += INDEX;
  for (const seg of segments) {
    if (seg === '') score += EMPTY;
    else if (seg === '*') score += SPLAT;
    else if (seg.startsWith(':')) score += PARAM;
    else score += STATIC;
  }
  return score;
}

function flattenRoutes<TDepKey extends string>(
  routes: readonly RouteObject<TDepKey>[],
  branches: RouteBranch<TDepKey>[] = [],
  parentMeta: RouteMeta<TDepKey>[] = [],
  parentPath = ''
): RouteBranch<TDepKey>[] {
  for (const route of routes) {
    const relativePath = route.path ?? '';
    const path = joinPaths([parentPath, relativePath]);
    const meta: RouteMeta<TDepKey> = { route, relativePath };
    const routesMeta = [...parentMeta, meta];

    if (route.children && route.children.length > 0) {
      flattenRoutes(route.children, branches, routesMeta, path);
    }
    if (route.path == null && !route.index && (!route.children || route.children.length === 0)) {
      continue;
    }
    branches.push({ compiled: [], routesMeta, score: computeScore(path, route.index === true) });
  }
  return branches;
}

/**
 * Every distinct, navigable full path pattern in a route tree (e.g. `/workspaces/:workspaceSlug`),
 * preserving `:param`/`*` segments as literal tokens rather than matching them against a URL. This
 * is the single source of truth for "list every route" consumers (e.g. a route-crawl manifest
 * generator) — it reuses the exact same parent-path + `joinPaths` composition `flattenRoutes` uses
 * for matching, so the crawl list can never drift from how the router itself resolves paths.
 *
 * Wildcard catch-all segments (`path: '*'`, used for not-found routes) are excluded — they aren't
 * a real page a user navigates to. A trailing slash produced by an index/`path: ''` child that
 * resolves to the same URL as its parent (e.g. a `path: ''` dashboard child under
 * `/workspaces/:workspaceSlug`) is stripped before dedup, so such children collapse into their
 * parent's single entry instead of appearing as a spurious near-duplicate.
 */
export function listRoutePaths(routes: readonly RouteObject[]): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];

  function walk(nodes: readonly RouteObject[], parentPath: string): void {
    for (const route of nodes) {
      const relativePath = route.path ?? '';
      if (relativePath !== '*') {
        const joined = joinPaths([parentPath, relativePath]);
        const full = joined.length > 1 ? joined.replace(/\/+$/, '') : joined;
        if (!seen.has(full)) {
          seen.add(full);
          paths.push(full);
        }
        if (route.children && route.children.length > 0) {
          walk(route.children, full);
        }
      }
    }
  }

  walk(routes, '');
  return paths;
}

function rankBranches<TDepKey extends string>(
  branches: RouteBranch<TDepKey>[]
): RouteBranch<TDepKey>[] {
  return branches
    .map((b, i) => ({ b, i }))
    .sort((a, z) => (z.b.score !== a.b.score ? z.b.score - a.b.score : a.i - z.i))
    .map((x) => x.b);
}

const escapeRegExp = (value: string): string =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * A static segment matches either as authored or in the percent-encoded form the browser and the
 * navigators report in `pathname` (`/über` -> `/%C3%BCber`, `/a b` -> `/a%20b`). Params are
 * decoded on the way out; static segments are compared against the raw pathname text, so they need
 * both forms.
 */
function staticSegmentSource(seg: string): string {
  let encodedUri: string;
  let encodedComponent: string;
  try {
    encodedUri = encodeURI(seg);
    encodedComponent = encodeURIComponent(seg);
  } catch {
    // A lone surrogate cannot be encoded, so it can never appear in a pathname: literal only.
    return escapeRegExp(seg);
  }
  const variants = [...new Set([seg, encodedUri, encodedComponent])];
  return variants.length === 1 ? escapeRegExp(seg) : `(?:${variants.map(escapeRegExp).join('|')})`;
}

/**
 * Compile a route `path` into a case-insensitive regular expression and the names of the params it
 * captures (`:name` segments, and `*` for a remainder). With `end` set the expression matches the
 * whole pathname, allowing a trailing slash; without it, it matches a prefix that ends at a segment
 * boundary.
 */
export function compilePath(path: string, end: boolean): { paramNames: string[]; regex: RegExp } {
  const paramNames: string[] = [];
  let source = '^';
  const segments = path.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '*') {
      paramNames.push('*');
      source += '(?:/(.*))?';
    } else if (seg.startsWith(':')) {
      paramNames.push(seg.slice(1));
      source += '/([^/]+)';
    } else {
      source += '/' + staticSegmentSource(seg);
    }
  }
  if (segments.length === 0) source += '(?:/)?';
  source += end ? '/?$' : '(?=/|$)';
  return { regex: new RegExp(source, 'i'), paramNames };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

interface PathMatch {
  params: Record<string, string>;
  pathname: string;
  pathnameBase: string;
}

/**
 * Match one route path against `pathname`, as react-router's `matchPath` does. `pattern` is the path,
 * or `{ path, end }`, with `end` as for {@link compilePath}; it is `true` unless set. Returns the
 * decoded params, the matched pathname and its `pathnameBase`, or `null` when the path does not match.
 */
export function matchPath(
  pattern: string | { readonly end?: boolean; readonly path: string },
  pathname: string
): PathMatch | null {
  const { path, end = true } = typeof pattern === 'string' ? { path: pattern } : pattern;
  return execCompiled(compilePath(path, end), pathname);
}

function execCompiled({ regex, paramNames }: CompiledPath, pathname: string): PathMatch | null {
  const match = regex.exec(pathname);
  if (!match) return null;

  const matchedPathname = match[0] === '' ? '/' : match[0];
  const captureGroups = match.slice(1);
  const params: Record<string, string> = {};
  let pathnameBase = matchedPathname;

  paramNames.forEach((name, i) => {
    const raw = captureGroups[i];
    if (name === '*') {
      const splat = raw ?? '';
      params['*'] = safeDecode(splat);
      // pathnameBase excludes the splat remainder
      pathnameBase = matchedPathname.slice(
        0,
        matchedPathname.length - (splat === '' ? 0 : splat.length + 1)
      );
    } else if (raw != null) {
      params[name] = safeDecode(raw);
    }
  });

  return {
    params,
    pathname: matchedPathname === '' ? '/' : matchedPathname,
    pathnameBase: trimTrailingSlashes(pathnameBase),
  };
}

/** `path` without its trailing slashes; the root stays `'/'`. */
function trimTrailingSlashes(path: string): string {
  let end = path.length;
  while (path[end - 1] === '/') end -= 1;
  return path.slice(0, end) || '/';
}

function matchBranch<TDepKey extends string>(
  branch: RouteBranch<TDepKey>,
  pathname: string
): RouteMatch<TDepKey>[] | null {
  let matchedParams: Record<string, string> = {};
  let matchedPathname = '/';
  const matches: RouteMatch<TDepKey>[] = [];

  for (let i = 0; i < branch.routesMeta.length; i++) {
    const meta = branch.routesMeta[i]!;
    const remaining =
      matchedPathname === '/' ? pathname : pathname.slice(matchedPathname.length) || '/';
    const m = execCompiled(
      branch.compiled[i]!,
      remaining.startsWith('/') ? remaining : `/${remaining}`
    );
    if (!m) return null;

    matchedParams = { ...matchedParams, ...m.params };
    // A route with no `paramsSchema` is unaffected. A route with one that rejects the
    // cumulative params so far makes this branch a non-match, same as a `matchPath` miss above;
    // `matchRoutes`'s ranked-branch loop then falls through to the next branch.
    if (meta.route.paramsSchema && !meta.route.paramsSchema.safeParse(matchedParams).success) {
      return null;
    }
    const fullPathname = joinPaths([matchedPathname, m.pathname]);
    // Joining an index or splat child, whose own base is `/`, leaves a slash at the end.
    const fullPathnameBase = trimTrailingSlashes(joinPaths([matchedPathname, m.pathnameBase]));
    matches.push({
      route: meta.route,
      params: { ...matchedParams },
      pathname: fullPathname === '' ? '/' : fullPathname,
      pathnameBase: fullPathnameBase,
    });
    if (m.pathnameBase !== '/') matchedPathname = fullPathnameBase;
  }
  return matches;
}

// Flatten + rank + compile once per route table. Keyed by array identity: a host keeps one
// table per router, and a table is not mutated after it is first matched against.
const branchCache = new WeakMap<readonly RouteObject<never>[], RouteBranch<never>[]>();

/**
 * In development, keeps the route tables of the page in a set under a `Symbol.for` key on `globalThis`, where
 * `statebloom-verify --browser` reads which pages there are to visit (`packages/testing/src/verify/cli.ts`).
 */
function noteRouteTable(routes: readonly RouteObject<never>[]): void {
  const key = Symbol.for('statebloom.route-tables');
  const scope = globalThis as { [key]?: Set<readonly RouteObject<never>[]> };
  (scope[key] ??= new Set()).add(routes);
}

function branchesFor<TDepKey extends string>(
  routes: readonly RouteObject<TDepKey>[]
): RouteBranch<TDepKey>[] {
  const cached = branchCache.get(routes as readonly RouteObject<never>[]);
  if (cached) return cached as RouteBranch<TDepKey>[];
  const branches = rankBranches(flattenRoutes(routes));
  for (const branch of branches) {
    branch.compiled = branch.routesMeta.map((meta, i) =>
      compilePath(meta.relativePath, i === branch.routesMeta.length - 1)
    );
  }
  branchCache.set(routes as readonly RouteObject<never>[], branches as RouteBranch<never>[]);
  try {
    // The bare expression is what a bundler replaces, so a production bundle drops the note.
    if (process.env.NODE_ENV !== 'production')
      noteRouteTable(routes as readonly RouteObject<never>[]);
  } catch {
    // No `process`: an unbundled page, which has no Vite dev server to verify.
  }
  return branches;
}

/**
 * Match `pathname` against a route table. Returns the chain of matches from the outermost layout
 * to the leaf, or `null` when no branch matches or a route's `paramsSchema` rejects its params.
 * Branches are tried in rank order and the first match wins. The compiled table is cached by array
 * identity, so keep one array per router and do not change it after the first match.
 */
export function matchRoutes<TDepKey extends string = string>(
  routes: readonly RouteObject<TDepKey>[],
  pathname: string
): RouteMatch<TDepKey>[] | null {
  const branches = branchesFor(routes);
  const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
  for (const branch of branches) {
    const matched = matchBranch(branch, normalized);
    if (matched) return matched;
  }
  return null;
}
