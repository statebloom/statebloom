// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { teardownAnnouncer } from '@statebloom/view';
import { ANNOUNCE_REPEAT_DELAY_MS } from '@statebloom/view/announcer';
import { createRouteTransition } from './transition.js';
import { createMemoryNavigator } from './navigator.js';
import { createTestHistoryNavigator as createHistoryNavigator } from './navigator.test.support.js';

function politeRegionText(): string {
  const el = document.querySelector<HTMLElement>('[data-sb-live-region="polite"]');
  return el?.textContent ?? '';
}

function politeRegionCount(): number {
  return document.querySelectorAll('[data-sb-live-region="polite"]').length;
}

/** Flush the announcer's clear-then-set deferred write so the region's text is observable. */
function flushAnnouncer(): void {
  vi.advanceTimersByTime(ANNOUNCE_REPEAT_DELAY_MS + 1);
}

let main: HTMLElement;

function mountMain(innerHtml = ''): HTMLElement {
  const el = document.createElement('main');
  el.id = 'main-content';
  el.innerHTML = innerHtml;
  document.body.append(el);
  return el;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  teardownAnnouncer();
  document.title = '';
  main = mountMain();
});

afterEach(() => {
  teardownAnnouncer();
  vi.useRealTimers();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
});

function controller(overrides?: { headingSelector?: string; searchIsNavigation?: boolean }) {
  return createRouteTransition({
    getContainer: () => document.getElementById('main-content'),
    ...overrides,
  });
}

describe('createRouteTransition — initial application (page load is not a route change)', () => {
  it('writes the title on the FIRST apply but moves no focus and announces nothing', () => {
    main.innerHTML = '<h1>Projects</h1>';
    const t = controller();
    const outcome = t.apply({ pathname: '/projects' }, { title: 'Projects · Example' });
    flushAnnouncer();
    expect(outcome.skipped).toBe('initial');
    expect(document.title).toBe('Projects · Example');
    expect(outcome.focused).toBeNull();
    expect(document.activeElement).not.toBe(main.querySelector('h1'));
    expect(outcome.announced).toBeNull();
    expect(politeRegionText()).toBe('');
  });
});

describe('createRouteTransition — forward navigation (AC1, AC2, AC3)', () => {
  it('moves focus to the new view h1 and writes the title', () => {
    const t = controller();
    t.apply({ pathname: '/' }, { title: 'Home' }); // baseline
    main.innerHTML = '<h1>Projects</h1>';
    const h1 = main.querySelector('h1')!;
    const outcome = t.apply({ pathname: '/projects' }, { title: 'Projects · Example' });
    expect(outcome.focused).toBe(h1);
    expect(document.activeElement).toBe(h1);
    expect(outcome.titled).toBe('Projects · Example');
    expect(document.title).toBe('Projects · Example');
  });

  it('makes the heading programmatically focusable WITHOUT joining the tab order', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1>';
    const h1 = main.querySelector<HTMLElement>('h1')!;
    t.apply({ pathname: '/projects' });
    expect(h1.getAttribute('tabindex')).toBe('-1');
    expect(h1.tabIndex).toBe(-1);
  });

  it('removes the injected tabindex once the heading loses focus (no permanent attribute)', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1><button id="b">go</button>';
    const h1 = main.querySelector<HTMLElement>('h1')!;
    t.apply({ pathname: '/projects' });
    expect(h1.hasAttribute('tabindex')).toBe(true);
    main.querySelector<HTMLElement>('#b')!.focus();
    expect(h1.hasAttribute('tabindex')).toBe(false);
  });

  it('preserves an author-supplied tabindex instead of clobbering it', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1 tabindex="0">Projects</h1>';
    const h1 = main.querySelector<HTMLElement>('h1')!;
    t.apply({ pathname: '/projects' });
    expect(h1.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(h1);
  });

  it('falls back to the main region when the new view has no h1', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<p>no heading here</p>';
    const outcome = t.apply({ pathname: '/plain' }, { announcement: 'Plain view' });
    expect(outcome.focused).toBe(main);
    expect(document.activeElement).toBe(main);
    expect(main.getAttribute('tabindex')).toBe('-1');
  });

  it("still announces on the container fallback even when the container's text contains the message", () => {
    // Guards `speak: 'auto'`. The suppression heuristic asks "did the focus move already speak the
    // route's identity?", which is only true when focus landed on a heading.
    // Here there is no heading, so focus falls back to the container, whose `textContent` is the
    // whole view and happens to mention "Plain view". Comparing against that text would silence the
    // announcement for exactly the case that needs it most: focusing a bare container announces
    // nothing useful, so the live region is the only channel left.
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<p>Welcome to the Plain view, which has no heading of its own.</p>';
    const outcome = t.apply({ pathname: '/plain' }, { announcement: 'Plain view' });
    expect(outcome.focused).toBe(main);
    expect(outcome.announced).toBe('Plain view');
  });

  it('focuses with preventScroll so the focus move never fights scroll restoration (AC6)', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1>';
    const h1 = main.querySelector<HTMLElement>('h1')!;
    const spy = vi.spyOn(h1, 'focus');
    t.apply({ pathname: '/projects' });
    expect(spy).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('announces through the SHARED single polite live region (AC2, AC7)', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<p>no heading</p>';
    const outcome = t.apply({ pathname: '/plain' }, { announcement: 'Plain view' });
    flushAnnouncer();
    expect(outcome.announced).toBe('Plain view');
    expect(politeRegionCount()).toBe(1);
    expect(politeRegionText()).toBe('Plain view');
    const region = document.querySelector('[data-sb-live-region="polite"]')!;
    expect(region.getAttribute('aria-live')).toBe('polite');
  });

  it('defaults the announcement text to the route title when none is given', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<p>no heading</p>';
    const outcome = t.apply({ pathname: '/plain' }, { title: 'Plain' });
    expect(outcome.announced).toBe('Plain');
  });
});

describe('createRouteTransition — one spoken channel per navigation', () => {
  it("suppresses the live-region announcement when the focused heading already speaks the route's identity", () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1>';
    const outcome = t.apply({ pathname: '/projects' }, { announcement: 'Projects' });
    flushAnnouncer();
    expect(outcome.focused).toBe(main.querySelector('h1'));
    expect(outcome.announced).toBeNull();
    expect(politeRegionText()).toBe('');
  });

  it('DOES announce when focus is opted out, so the route change is never silent (AC5 + AC2)', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1>';
    const outcome = t.apply({ pathname: '/projects' }, { announcement: 'Projects', focus: 'none' });
    flushAnnouncer();
    expect(outcome.focused).toBeNull();
    expect(outcome.announced).toBe('Projects');
    expect(politeRegionText()).toBe('Projects');
  });

  it('announces when the focused heading text does NOT carry the announcement', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Acme</h1>';
    const outcome = t.apply({ pathname: '/projects' }, { announcement: 'Projects' });
    flushAnnouncer();
    expect(outcome.announced).toBe('Projects');
  });

  it("speak: 'always' announces even when the heading repeats the text", () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1>';
    const outcome = t.apply(
      { pathname: '/projects' },
      { announcement: 'Projects', speak: 'always' }
    );
    flushAnnouncer();
    expect(outcome.announced).toBe('Projects');
    expect(politeRegionText()).toBe('Projects');
  });

  it("speak: 'never' announces nothing even with no focus target at all", () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.remove();
    const outcome = t.apply({ pathname: '/gone' }, { announcement: 'Gone', speak: 'never' });
    flushAnnouncer();
    expect(outcome.focused).toBeNull();
    expect(outcome.announced).toBeNull();
    expect(politeRegionText()).toBe('');
  });
});

describe('createRouteTransition — AC5 focus override / redirect', () => {
  it('redirects focus to an explicit element', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1><div id="panel">Panel</div>';
    const panel = main.querySelector<HTMLElement>('#panel')!;
    const outcome = t.apply({ pathname: '/projects' }, { focus: panel });
    expect(outcome.focused).toBe(panel);
    expect(document.activeElement).toBe(panel);
    expect(panel.getAttribute('tabindex')).toBe('-1');
  });

  it('redirects focus through a resolver function evaluated at apply time', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1><div id="panel">Panel</div>';
    const outcome = t.apply(
      { pathname: '/projects' },
      { focus: () => main.querySelector<HTMLElement>('#panel') }
    );
    expect(outcome.focused).toBe(main.querySelector('#panel'));
  });

  it("'container' pins focus to the main region even when an h1 exists", () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1>';
    const outcome = t.apply({ pathname: '/projects' }, { focus: 'container' });
    expect(outcome.focused).toBe(main);
  });

  it('falls back to the default target when a resolver returns nothing', () => {
    const t = controller();
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Projects</h1>';
    const outcome = t.apply({ pathname: '/projects' }, { focus: () => null });
    expect(outcome.focused).toBe(main.querySelector('h1'));
  });

  it('honours a custom headingSelector', () => {
    const t = createRouteTransition({
      getContainer: () => document.getElementById('main-content'),
      headingSelector: '[data-route-heading]',
    });
    t.apply({ pathname: '/' });
    main.innerHTML = '<h1>Ignored</h1><div data-route-heading>Real</div>';
    const outcome = t.apply({ pathname: '/projects' });
    expect(outcome.focused).toBe(main.querySelector('[data-route-heading]'));
  });
});

describe('createRouteTransition — AC4 hash-only and same-URL navigations', () => {
  it('does nothing at all for a hash-only change', () => {
    const t = controller();
    t.apply({ pathname: '/projects', search: '?q=1', hash: '' }, { title: 'Projects' });
    main.innerHTML = '<h1>Projects</h1>';
    t.apply({ pathname: '/projects', search: '?q=1', hash: '#section' }, { title: 'CHANGED' });
    flushAnnouncer();
    const outcome = t.apply(
      { pathname: '/projects', search: '?q=1', hash: '#other' },
      { title: 'CHANGED' }
    );
    expect(outcome.skipped).toBe('hash-only');
    expect(outcome.focused).toBeNull();
    expect(outcome.announced).toBeNull();
    expect(outcome.titled).toBeNull();
    expect(document.title).toBe('Projects');
    expect(politeRegionText()).toBe('');
    expect(document.activeElement).not.toBe(main.querySelector('h1'));
  });

  it('does nothing at all for a repeated identical URL', () => {
    const t = controller();
    t.apply({ pathname: '/projects' }, { title: 'Projects' });
    main.innerHTML = '<h1>Projects</h1>';
    const outcome = t.apply({ pathname: '/projects' }, { title: 'CHANGED' });
    flushAnnouncer();
    expect(outcome.skipped).toBe('same-url');
    expect(outcome.focused).toBeNull();
    expect(outcome.announced).toBeNull();
    expect(document.title).toBe('Projects');
    expect(politeRegionText()).toBe('');
  });

  it('treats a search-string-only change as no navigation: no focus move, announcement or title write', () => {
    const t = controller();
    t.apply({ pathname: '/projects', search: '' }, { title: 'Projects' });
    main.innerHTML = '<input id="filter" /><h1>Projects</h1>';
    const filter = main.querySelector<HTMLInputElement>('#filter')!;
    filter.focus();
    flushAnnouncer();
    const outcome = t.apply({ pathname: '/projects', search: '?q=a' }, { title: 'CHANGED' });
    flushAnnouncer();
    expect(outcome.skipped).toBe('search-only');
    expect(outcome.focused).toBeNull();
    expect(outcome.announced).toBeNull();
    expect(outcome.titled).toBeNull();
    expect(document.title).toBe('Projects');
    expect(politeRegionText()).toBe('');
    expect(document.activeElement).toBe(filter);
  });

  it('still treats a pathname change as a navigation when the search changes with it', () => {
    const t = controller();
    t.apply({ pathname: '/projects', search: '?q=a' });
    main.innerHTML = '<h1>Tasks</h1>';
    const outcome = t.apply({ pathname: '/tasks', search: '?q=b' }, { title: 'Tasks' });
    expect(outcome.skipped).toBeNull();
    expect(outcome.focused).toBe(main.querySelector('h1'));
  });

  it('searchIsNavigation: true makes a search-string-only change a real navigation', () => {
    const t = controller({ searchIsNavigation: true });
    t.apply({ pathname: '/projects', search: '' });
    main.innerHTML = '<h1>Open</h1>';
    const outcome = t.apply({ pathname: '/projects', search: '?status=open' }, { title: 'Open' });
    expect(outcome.skipped).toBeNull();
    expect(outcome.titled).toBe('Open');
    expect(outcome.focused).toBe(main.querySelector('h1'));
    expect(t.apply({ pathname: '/projects', search: '?status=open', hash: '#x' }).skipped).toBe(
      'hash-only'
    );
  });

  it('does not dedupe on Location.key, which is fresh even for an identical URL', () => {
    const nav = createMemoryNavigator(['/projects']);
    const first = nav.getLocation();
    nav.navigate('/projects');
    const second = nav.getLocation();
    expect(second.key).not.toBe(first.key);
    const t = controller();
    t.apply(first, { title: 'A' });
    expect(t.apply(second, { title: 'B' }).skipped).toBe('same-url');
    expect(document.title).toBe('A');
  });
});

describe('createRouteTransition — AC2/AC3 back/forward parity', () => {
  function harness() {
    const nav = createMemoryNavigator(['/a']);
    const t = controller();
    const titles = (p: string): string => (p === '/b' ? 'B page' : 'A page');
    const outcomes: { announced: string | null; pathname: string; titled: string | null }[] = [];
    const evaluate = (): void => {
      const loc = nav.getLocation();
      const o = t.apply(loc, { announcement: titles(loc.pathname), title: titles(loc.pathname) });
      outcomes.push({ announced: o.announced, pathname: loc.pathname, titled: o.titled });
    };
    nav.subscribe(evaluate);
    evaluate(); // initial
    return { evaluate, nav, outcomes };
  }

  it('announces a back traversal identically to the equivalent forward navigation', () => {
    main.innerHTML = '<p>no heading</p>';
    const { nav, outcomes } = harness();
    nav.navigate('/b'); // forward to B
    nav.navigate('/a'); // forward to A  (announced)
    const forwardToA = outcomes.at(-1)!;
    nav.navigate('/b'); // forward to B again
    nav.go(-1); // back to A
    const backToA = outcomes.at(-1)!;
    expect(backToA.pathname).toBe('/a');
    expect(backToA.announced).toBe(forwardToA.announced);
    expect(backToA.announced).toBe('A page');
  });

  it('updates document.title on a back traversal', () => {
    main.innerHTML = '<p>no heading</p>';
    const { nav } = harness();
    nav.navigate('/b');
    expect(document.title).toBe('B page');
    nav.go(-1);
    expect(document.title).toBe('A page');
  });

  it('fires for a History-API popstate traversal (AC3 back/forward)', () => {
    main.innerHTML = '<p>no heading</p>';
    const nav = createHistoryNavigator();
    const t = controller();
    const titles = (p: string): string => (p === '/b' ? 'B page' : 'A page');
    nav.subscribe(() => {
      const loc = nav.getLocation();
      t.apply(loc, { announcement: titles(loc.pathname), title: titles(loc.pathname) });
    });
    nav.navigate('/a');
    nav.navigate('/b');
    expect(document.title).toBe('B page');
    // Simulate the browser traversal: URL rolls back, then popstate fires.
    window.history.replaceState(null, '', '/a');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(document.title).toBe('A page');
  });
});
