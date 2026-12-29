// The router loop most pages need, so that an application does not write it: match each location,
// publish the match, mount the route's view, then move focus, announce and set the title, and turn
// clicks on same-origin links into navigations. It is built from this package's public parts alone,
// so a host with other needs writes its own loop from the same ones.
import { setCurrentMatch } from './current-match.js';
import { shouldHandleLinkClick } from './intercept.js';
import type { Location } from './location.js';
import { matchRoutes, type RouteMatch, type RouteObject } from './match.js';
import type { RouterNavigator } from './navigator.js';
import { createRouteTransition, type RouteTransitionMeta } from './transition.js';

/** What {@link startRouter} joins. */
export interface StartRouterOptions<TDepKey extends string = string> {
  /** The element the routes mount into. It holds only what the router mounts. */
  readonly container: HTMLElement;
  /**
   * What to mount when a `lazy` route fails to load. The failure is also given to `reportError`.
   * Without it the container stays empty.
   */
  readonly loadError?: NonNullable<RouteObject['mount']>;
  readonly navigator: RouterNavigator;
  readonly routes: readonly RouteObject<TDepKey>[];
  /**
   * The page name of a location, which becomes `document.title` and the announcement, or both
   * separately. `match` is the matched leaf, `undefined` when no route matched.
   */
  readonly title: (
    match: RouteMatch<TDepKey> | undefined,
    location: Location
  ) => RouteTransitionMeta | string;
}

interface Level {
  readonly dispose: (() => void) | undefined;
  /** What has to be equal for the level to stay mounted. */
  readonly key: unknown;
  readonly outlet: HTMLElement;
}

/**
 * Show the navigator's location in `container`, then each navigation. A `layout` stays mounted while
 * the matched branch keeps it; the leaf is mounted again when its route or pathname changes, and
 * stays for a change of the query or the fragment alone. A `lazy` leaf keeps the old view until its
 * module has loaded, and the navigator restores the scroll position after that.
 *
 * Returns a function that unmounts the views and stops the loop. It does not dispose the navigator.
 */
export function startRouter<TDepKey extends string = string>(
  options: StartRouterOptions<TDepKey>
): () => void {
  const { container, navigator, routes, title } = options;
  const ownerDocument = container.ownerDocument;
  const transition = createRouteTransition({ getContainer: () => container });
  const levels: Level[] = [];
  /** Counts the navigations, so that a view that loads late for an old one is dropped. */
  let current = 0;
  let isFirst = true;

  function unmountFrom(depth: number): void {
    while (levels.length > depth) levels.pop()!.dispose?.();
  }

  /** Mounts the layouts of the branch that are not mounted yet; returns where the leaf goes. */
  function mountLayouts(matches: readonly RouteMatch<TDepKey>[]): {
    depth: number;
    outlet: HTMLElement;
  } {
    let depth = 0;
    let outlet = container;
    for (const { route } of matches.slice(0, -1)) {
      if (route.layout === undefined) continue;
      if (levels[depth]?.key !== route) {
        unmountFrom(depth);
        levels.push({ key: route, ...route.layout(outlet) });
      }
      outlet = levels[depth]!.outlet;
      depth += 1;
    }
    return { depth, outlet };
  }

  function show(): Promise<void> | undefined {
    const navigation = ++current;
    const location = navigator.getLocation();
    const matches = matchRoutes(routes as RouteObject<TDepKey>[], location.pathname) ?? [];
    const leaf = matches.at(-1);
    if (leaf !== undefined) setCurrentMatch(leaf.params, leaf.pathnameBase);
    const named = title(leaf, location);
    const meta = typeof named === 'string' ? { announcement: named, title: named } : named;
    const initial = isFirst;
    isFirst = false;

    const commit = (mount: RouteObject['mount'], leafKey: unknown): void => {
      const { depth, outlet } = mountLayouts(matches);
      if (levels[depth]?.key !== leafKey || levels.length > depth + 1) {
        unmountFrom(depth);
        levels.push({ key: leafKey, dispose: mount?.(outlet), outlet });
      }
      transition.apply(location, meta);
    };

    const leafKey = leaf === undefined ? undefined : keyOf(leaf.route, leaf.pathname);
    const { lazy } = leaf?.route ?? {};
    if (lazy === undefined || levels.some((level) => level.key === leafKey)) {
      commit(leaf?.route.mount, leafKey);
      return undefined;
    }
    // The page load is not a route change. Record it now, so that a navigation made before the
    // module arrives moves focus.
    if (initial) transition.apply(location, meta);
    return lazy().then(
      (module) => {
        if (navigation === current) commit(module.mount, leafKey);
      },
      (error: unknown) => {
        reportError(error);
        // A key of its own, so that the next visit loads the module again.
        if (navigation === current) commit(options.loadError, Symbol('load-error'));
      }
    );
  }

  const keys = new WeakMap<RouteObject<TDepKey>, Map<string, object>>();
  /** One object per route and pathname, so that levels compare by identity. */
  function keyOf(route: RouteObject<TDepKey>, pathname: string): object {
    let byPath = keys.get(route);
    if (byPath === undefined) keys.set(route, (byPath = new Map()));
    let key = byPath.get(pathname);
    if (key === undefined) byPath.set(pathname, (key = {}));
    return key;
  }

  function onClick(event: MouseEvent): void {
    const link = event
      .composedPath()
      .find((node): node is HTMLAnchorElement => (node as Element).localName === 'a');
    if (link === undefined || !link.href) return;
    const sameOrigin = link.origin === ownerDocument.defaultView?.location.origin;
    const download = link.hasAttribute('download');
    if (!shouldHandleLinkClick(event, { download, sameOrigin, target: link.target })) return;
    event.preventDefault();
    navigator.navigate(`${link.pathname}${link.search}${link.hash}`);
  }

  const unsubscribe = navigator.subscribe(show);
  ownerDocument.addEventListener('click', onClick);
  // A lazy first view has no navigation waiting for it, and its failure is reported above.
  void show();

  return () => {
    current += 1;
    unsubscribe();
    ownerDocument.removeEventListener('click', onClick);
    unmountFrom(0);
  };
}
