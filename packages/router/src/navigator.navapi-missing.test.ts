// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNavigationApiNavigator, type RouterNavigator } from './navigator.js';
import { createRouteTransition } from './transition.js';

const made: RouterNavigator[] = [];
const create = (...args: Parameters<typeof createNavigationApiNavigator>): RouterNavigator => {
  const nav = createNavigationApiNavigator(...args);
  made.push(nav);
  return nav;
};

beforeEach(() => {
  vi.stubGlobal('navigation', undefined);
  Object.defineProperty(window, 'navigation', { configurable: true, value: undefined });
  window.history.replaceState(null, '', '/a');
  document.body.innerHTML = '<main id="m"><h1>A</h1><h2 id="part">Part</h2></main>';
});

afterEach(() => {
  for (const nav of made.splice(0)) nav.dispose();
  Reflect.deleteProperty(window, 'navigation');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/');
});

describe('createNavigationApiNavigator without window.navigation', () => {
  it('says so once in development', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    create();
    create();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('createHistoryNavigator');
  });

  it('navigates, follows Back, and supports the route transition', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const nav = create();
    const transition = createRouteTransition({ getContainer: () => document.getElementById('m') });
    transition.apply(nav.getLocation(), { title: 'A' });
    const seen: string[] = [];
    nav.subscribe(() => seen.push(nav.getLocation().pathname));

    nav.navigate('/b');
    transition.apply(nav.getLocation(), { title: 'B' });
    expect(window.location.pathname).toBe('/b');
    expect(document.title).toBe('B');
    expect(document.activeElement).toBe(document.querySelector('h1'));

    nav.navigate('#part');
    await Promise.resolve();
    expect(document.activeElement).toBe(document.getElementById('part'));

    window.history.replaceState(null, '', '/a');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(seen).toEqual(['/b', '/b', '/a']);
  });

  it('still loads a destination isDocumentNavigation names as a document', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => undefined);
    const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => undefined);
    const nav = create(undefined, {
      isDocumentNavigation: (url) => url.pathname.startsWith('/api/'),
    });
    nav.navigate('/api/start');
    nav.navigate('/api/again', { replace: true });
    expect(assign).toHaveBeenCalledExactlyOnceWith('/api/start');
    expect(replace).toHaveBeenCalledExactlyOnceWith('/api/again');
    expect(window.location.pathname).toBe('/a');
    nav.navigate('/b');
    expect(window.location.pathname).toBe('/b');
    expect(() => nav.navigate('https://evil.example/api/x')).toThrow(TypeError);
  });
});
