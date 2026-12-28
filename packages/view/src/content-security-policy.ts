// The Content-Security-Policy an application built with StateBloom runs under. The browser tests of
// `view`, `ui` and `local-first` serve their pages with it, and a project from `create-statebloom`
// sends it. This module imports nothing, so a Vite config, a server or a deploy script can load it
// in Node without the renderer.

/** The sources of each directive, by the directive's name. */
export type ContentSecurityPolicy = Readonly<Record<string, readonly string[]>>;

/**
 * The policy of a page. `trusted-types` names the policy lit-html creates for its templates: without
 * it no template renders. Add what your application loads from elsewhere, for example
 * `{ ...PAGE_POLICY, 'connect-src': ["'self'", 'https://api.example.com'] }`.
 */
export const PAGE_POLICY = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'data:'],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  'require-trusted-types-for': ["'script'"],
  'trusted-types': ['lit-html'],
} as const satisfies ContentSecurityPolicy;

/**
 * The policy of a `@statebloom/local-first` store worker, for the response of the worker's own
 * script: a worker does not take the policy of its page. PGlite is WebAssembly, and it fetches its
 * files. A worker that sends writes to another origin needs that origin in `connect-src`.
 */
export const STORE_WORKER_POLICY = {
  'default-src': ["'none'"],
  'script-src': ["'self'", "'wasm-unsafe-eval'"],
  'connect-src': ["'self'"],
  'require-trusted-types-for': ["'script'"],
  'trusted-types': ["'none'"],
} as const satisfies ContentSecurityPolicy;

/** The value of the `Content-Security-Policy` header for `policy`. */
export function policyHeader(policy: ContentSecurityPolicy): string {
  return Object.entries(policy)
    .map(([directive, sources]) => [directive, ...sources].join(' '))
    .join('; ');
}
