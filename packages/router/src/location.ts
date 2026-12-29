import { PLACEHOLDER_ORIGIN, resolveSameOrigin } from './same-origin.js';

/** A history entry as the router sees it: the URL parts, the `state` passed to the navigation that
 * made it (`null` when none was), and a `key` minted fresh for every navigation. */
export interface Location {
  hash: string;
  key: string;
  pathname: string;
  search: string;
  state: unknown;
}

/** A navigation target: a path string (absolute, or relative to the current pathname), or its parts. */
export type To = string | { hash?: string; pathname?: string; search?: string };

/** Splits `href` into `pathname`, `search` (with its `?`) and `hash` (with its `#`); absent parts are `''`. */
export function parsePath(href: string): { hash: string; pathname: string; search: string } {
  let pathname = href;
  let search = '';
  let hash = '';

  const hashIndex = pathname.indexOf('#');
  if (hashIndex >= 0) {
    hash = pathname.slice(hashIndex);
    pathname = pathname.slice(0, hashIndex);
  }
  const searchIndex = pathname.indexOf('?');
  if (searchIndex >= 0) {
    search = pathname.slice(searchIndex);
    pathname = pathname.slice(0, searchIndex);
  }
  return { pathname, search, hash };
}

/** Joins the parts into one path. `pathname` defaults to `'/'`; a missing `?`/`#` prefix is added, and
 * an empty or bare `?`/`#` part is dropped. */
export function createPath(partial: { hash?: string; pathname?: string; search?: string }): string {
  const pathname = partial.pathname ?? '/';
  let search = partial.search ?? '';
  let hash = partial.hash ?? '';
  if (search && search !== '?') search = search.startsWith('?') ? search : `?${search}`;
  else search = '';
  if (hash && hash !== '#') hash = hash.startsWith('#') ? hash : `#${hash}`;
  else hash = '';
  return pathname + search + hash;
}

/** Joins `paths` with `/` and collapses every run of slashes into one. */
export function joinPaths(paths: string[]): string {
  return paths.join('/').replaceAll(/\/\/+/g, '/');
}

/** Removes a case-insensitive `basename` prefix from `pathname` when it ends at a segment boundary
 * (`'/'` when nothing remains); otherwise returns `pathname` unchanged. */
export function stripBasename(pathname: string, basename: string): string {
  // `<base href>` and Vite's `BASE_URL` end in a slash, which is not part of the prefix.
  const prefix = basename.endsWith('/') ? basename.slice(0, -1) : basename;
  if (prefix === '') return pathname;
  if (!pathname.toLowerCase().startsWith(prefix.toLowerCase())) return pathname;
  const next = pathname.slice(prefix.length);
  if (next !== '' && !next.startsWith('/')) return pathname; // not a segment boundary
  return next === '' ? '/' : next;
}

/** Resolves `to` against `fromPathname`: an absolute pathname is kept, a relative one is appended to
 * `fromPathname` (no `..` handling), and an empty one keeps `fromPathname`. Throws a `TypeError` when
 * the result would name another host, as a pathname starting with `//` or `/\` does. */
export function resolveTo(to: To, fromPathname: string): string {
  const parts =
    typeof to === 'string'
      ? parsePath(to)
      : { pathname: to.pathname ?? '', search: to.search ?? '', hash: to.hash ?? '' };
  let pathname = parts.pathname;
  if (pathname === '') {
    pathname = fromPathname;
  } else if (!pathname.startsWith('/')) {
    const base = fromPathname.endsWith('/') ? fromPathname.slice(0, -1) : fromPathname;
    pathname = joinPaths([base, pathname]);
  }
  const path = createPath({ pathname, search: parts.search, hash: parts.hash });
  resolveSameOrigin(path, `${PLACEHOLDER_ORIGIN}/`, PLACEHOLDER_ORIGIN);
  return path;
}
