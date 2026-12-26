// A minimal, domain-free demonstration of `@statebloom/router`. It news up a navigator and a
// two-route table, matches a URL against it, drives back/forward navigation, and publishes the
// active match into the shared `currentMatch` signal: the loop a real host runs, with none of a real
// host's stores or framework. Everything here is generic router API; nothing imports an application type.
// The docs site's Routing guide prints the code between the docgen-example markers.
import { z } from 'zod';
import {
  createMemoryNavigator,
  currentMatch,
  matchRoutes,
  setCurrentMatch,
  type RouteMatch,
  type RouteObject,
  type RouterNavigator,
} from '@statebloom/router';

// docgen-example:start routes
// This demo's own closed dependency-key union, bound into the generic `RouteObject<TDepKey>` so the
// router package never sees a name from here. A real host would name its stores/services instead.
export type DemoDepKey = 'clock' | 'logger';

/** A two-route table: a static home route and a `:thingId` detail route guarded by a Zod schema that
 * only accepts numeric ids. A non-numeric id makes the detail branch not match, so matching falls
 * through to the `*` catch-all: the router's fail-through posture, host-agnostic. */
export const demoRoutes = [
  { path: '/', deps: ['logger'] },
  { path: '/things/:thingId', paramsSchema: z.object({ thingId: z.string().regex(/^\d+$/) }) },
  { path: '*' },
] as const satisfies RouteObject<DemoDepKey>[];

/** Match a pathname against the demo table and publish the leaf match into the shared signal: the
 * write a host's router loop performs on every resolved navigation. Returns the matched chain. */
export function resolve(pathname: string): RouteMatch<DemoDepKey>[] | null {
  const matches = matchRoutes(demoRoutes, pathname);
  const leaf = matches?.at(-1);
  if (leaf) setCurrentMatch(leaf.params, leaf.pathnameBase);
  return matches;
}
// docgen-example:end routes

export interface RouterDemoResult {
  /** The navigator the demo drove, exposed so a caller (or test) can inspect final location/history. */
  navigator: RouterNavigator;
  /** The path pattern each visited URL resolved to (`'*'` for the not-found fall-through). */
  visited: { matchedPattern: string | undefined; pathname: string }[];
}

/**
 * Drive a short navigation session: start at `/`, push a valid detail URL, push an invalid detail URL
 * (numeric-only guard rejects it → resolves to `*`), then go back one entry. Returns what each step
 * resolved to plus the navigator, so the whole thing is assertable without any DOM or host wiring.
 */
export function runRouterDemo(): RouterDemoResult {
  const navigator = createMemoryNavigator(['/']);
  const visited: RouterDemoResult['visited'] = [];

  const visit = (to?: string): void => {
    if (to) navigator.navigate(to);
    const { pathname } = navigator.getLocation();
    const matches = resolve(pathname);
    visited.push({ pathname, matchedPattern: matches?.at(-1)?.route.path });
  };

  visit(); // '/'            → matches '/'
  visit('/things/42'); // valid id     → matches '/things/:thingId'
  visit('/things/not-a-number'); // guard rejects → falls through to '*'
  navigator.go(-1); // back one entry, to '/things/42'
  visit();

  return { navigator, visited };
}

/** Read the currently-published active match (what a view/param-accessor would observe). */
export function activeMatch(): { params: Readonly<Record<string, string>>; pathnameBase: string } {
  return currentMatch.peek();
}
