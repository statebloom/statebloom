import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { matchPath, matchRoutes, type RouteObject } from './match.js';

// Named mount stubs used as route identity markers in assertions.
const mkMount = (label: string) => Object.assign(() => () => {}, { _label: label });

describe('the note for statebloom-verify', () => {
  it('has each route table that was matched against, in development', () => {
    const routes: RouteObject[] = [{ path: '/' }, { path: '/summary' }];
    matchRoutes(routes, '/');
    const tables = (globalThis as Record<symbol, unknown>)[Symbol.for('statebloom.route-tables')];
    expect(tables).toContain(routes);
  });
});

describe('matchPath', () => {
  it('takes a path or { path, end }, with end true unless set', () => {
    expect(matchPath('/a/:id', '/a/1')?.params).toEqual({ id: '1' });
    expect(matchPath('/a', '/a/b')).toBeNull();
    expect(matchPath({ path: '/a' }, '/a/b')).toBeNull();
    expect(matchPath({ path: '/a', end: false }, '/a/b')?.pathname).toBe('/a');
  });
  it('matches static and extracts no params', () => {
    expect(matchPath('projects', '/projects')).toMatchObject({
      params: {},
      pathnameBase: '/projects',
    });
  });
  it('extracts a :param (decoded)', () => {
    expect(matchPath('projects/:projectSlug', '/projects/a%20b')?.params).toEqual({
      projectSlug: 'a b',
    });
  });
  it('splat matches a prefix and exposes remainder + pathnameBase without it', () => {
    const m = matchPath(
      { path: 'workspaces/:workspaceSlug/*', end: false },
      '/workspaces/w1/projects/p'
    );
    expect(m?.params).toEqual({ workspaceSlug: 'w1', '*': 'projects/p' });
    expect(m?.pathnameBase).toBe('/workspaces/w1');
  });
  it('returns null on mismatch', () => {
    expect(matchPath('projects', '/tasks')).toBeNull();
  });
});

describe('matchRoutes', () => {
  const list = mkMount('list');
  const shell = mkMount('shell');
  const dashboard = mkMount('dashboard');
  const tasks = mkMount('tasks');
  const notfound = mkMount('notfound');

  const routes: RouteObject[] = [
    { path: 'projects', mount: list },
    {
      path: 'projects/:projectSlug',
      mount: shell,
      children: [
        { index: true, mount: dashboard },
        { path: 'tasks', mount: tasks },
      ],
    },
    { path: '*', mount: notfound },
  ];

  it('prefers static over splat', () => {
    const m = matchRoutes(routes, '/projects');
    expect(m?.at(-1)?.route.mount).toBe(list);
  });

  it('matches an index child and merges params', () => {
    const m = matchRoutes(routes, '/projects/p1');
    expect(m?.map((x) => x.route.mount)).toEqual([shell, dashboard]);
    expect(m?.at(-1)?.params).toEqual({ projectSlug: 'p1' });
  });

  it('matches a named child (Outlet chain) and merges params', () => {
    const m = matchRoutes(routes, '/projects/p1/tasks');
    expect(m?.map((x) => x.route.mount)).toEqual([shell, tasks]);
    expect(m?.at(-1)?.params).toEqual({ projectSlug: 'p1' });
  });

  it('falls back to splat catch-all', () => {
    const m = matchRoutes(routes, '/nope');
    expect(m?.at(-1)?.route.mount).toBe(notfound);
  });
});

// Runtime (Zod) validation of route params. A route's attached `paramsSchema` is
// validated against the cumulative matched-params object at that route's level; a failure
// makes that branch behave as if it never matched, so `matchRoutes` falls through to the
// next-ranked branch (here, the catch-all `*`) exactly as it does for a routing miss.
describe('matchRoutes — paramsSchema validation', () => {
  const detail = mkMount('detail');
  const notfound = mkMount('notfound');
  const slugSchema = z.object({ workspaceSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) });

  const routes: RouteObject[] = [
    { path: 'workspaces/:workspaceSlug', mount: detail, paramsSchema: slugSchema },
    { path: '*', mount: notfound },
  ];

  it('matches and exposes params when the value satisfies its attached schema', () => {
    const m = matchRoutes(routes, '/workspaces/acme-inc');
    expect(m?.at(-1)?.route.mount).toBe(detail);
    expect(m?.at(-1)?.params).toEqual({ workspaceSlug: 'acme-inc' });
  });

  it('falls through to the next-ranked branch (not-found) when the param fails its schema', () => {
    const m = matchRoutes(routes, '/workspaces/Not_Valid_Slug!');
    expect(m?.at(-1)?.route.mount).toBe(notfound);
  });

  it('a route with no schema attached is completely unaffected (byte-identical behavior)', () => {
    const routesNoSchema: RouteObject[] = [{ path: 'workspaces/:workspaceSlug', mount: detail }];
    const m = matchRoutes(routesNoSchema, '/workspaces/Not_Valid_Slug!');
    expect(m?.at(-1)?.route.mount).toBe(detail);
    expect(m?.at(-1)?.params).toEqual({ workspaceSlug: 'Not_Valid_Slug!' });
  });
});

describe('static segments with non-ASCII / reserved characters', () => {
  const mount = mkMount('m');
  const routes: RouteObject[] = [
    { path: '/über', mount },
    { path: '/a b', mount },
    { path: '/100%', mount },
    { path: '/c+d', mount },
    { path: '*', mount },
  ];
  const resolve = (pathname: string) => matchRoutes(routes, pathname)?.at(-1)?.route.path;

  it('/über matches the pathname the platform reports', () => {
    expect(resolve(new URL('http://x/über').pathname)).toBe('/über');
    expect(resolve(new URL('http://x/a b').pathname)).toBe('/a b');
  });
  it('space, %, + and non-ASCII statics match their reported pathname', () => {
    expect(resolve('/%C3%BCber')).toBe('/über');
    expect(resolve('/%c3%bcber')).toBe('/über');
    expect(resolve('/a%20b')).toBe('/a b');
    expect(resolve(new URL('http://x/100%25').pathname)).toBe('/100%');
    expect(resolve(new URL('http://x/c+d').pathname)).toBe('/c+d');
    expect(resolve('/c%2Bd')).toBe('/c+d');
  });
  it('an unrelated path still falls through to the splat', () => {
    expect(resolve('/%C3%BCber2')).toBe('*');
  });
});

describe('matchRoutes compiles a route table once', () => {
  const mount = mkMount('m');
  const table = (): RouteObject[] => [
    ...Array.from({ length: 50 }, (_, i) => ({ path: `/section-${i}/:id`, mount })),
    { path: '*', mount },
  ];

  it('constructs no RegExp on later calls with the same table', () => {
    const routes = table();
    const RealRegExp = RegExp;
    let constructed = 0;
    globalThis.RegExp = new Proxy(RealRegExp, {
      construct(target, args, newTarget) {
        constructed += 1;
        return Reflect.construct(target, args, newTarget) as object;
      },
    });
    try {
      matchRoutes(routes, '/nope/1');
      constructed = 0;
      expect(matchRoutes(routes, '/nope/2')?.at(-1)?.route.path).toBe('*');
      expect(matchRoutes(routes, '/section-7/x')?.at(-1)?.params).toEqual({ id: 'x' });
    } finally {
      globalThis.RegExp = RealRegExp;
    }
    expect(constructed).toBe(0);
  });

  it('a distinct table with the same shape matches identically', () => {
    const a = table();
    const b = table();
    expect(matchRoutes(a, '/section-3/q')?.at(-1)?.params).toEqual(
      matchRoutes(b, '/section-3/q')?.at(-1)?.params
    );
    expect(matchRoutes(a, '/section-3/q')?.at(-1)?.route).toBe(a[3]);
    expect(matchRoutes(b, '/section-3/q')?.at(-1)?.route).toBe(b[3]);
  });
});

describe('pathnameBase has no trailing slash', () => {
  const mount = () => {};
  const table = [
    {
      path: 'ws/:w',
      layout: () => ({ outlet: document.body }),
      children: [
        { index: true, mount },
        { path: 'tasks/:t', mount },
        { path: '*', mount },
      ],
    },
    { path: '*', mount },
  ] as unknown as RouteObject[];

  it.each([
    ['a nested index route', '/ws/a'],
    ['a nested index route on a URL with a trailing slash', '/ws/a/'],
    ['a nested splat route', '/ws/a/x/y'],
  ])('for %s', (_name, pathname) => {
    expect(matchRoutes(table, pathname)?.at(-1)?.pathnameBase).toBe('/ws/a');
  });

  it('for a matched URL that ends in a slash', () => {
    expect(matchPath('u/:id', '/u/x/')?.pathnameBase).toBe('/u/x');
  });

  it('keeps the root as "/"', () => {
    const root = [{ path: '/', children: [{ index: true, mount }] }] as unknown as RouteObject[];
    expect(matchRoutes(root, '/')?.at(-1)?.pathnameBase).toBe('/');
  });
});
