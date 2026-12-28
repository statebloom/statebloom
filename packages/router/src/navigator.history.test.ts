// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestHistoryNavigator as createHistoryNavigator } from './navigator.test.support.js';

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('createHistoryNavigator', () => {
  it('reads the current window location', () => {
    window.history.replaceState(null, '', '/workspaces/w1?x=1');
    const nav = createHistoryNavigator();
    expect(nav.getLocation().pathname).toBe('/workspaces/w1');
    expect(nav.getLocation().search).toBe('?x=1');
  });

  it('push updates the URL and notifies', () => {
    window.history.replaceState(null, '', '/');
    const nav = createHistoryNavigator();
    const listener = vi.fn();
    nav.subscribe(listener);
    nav.navigate('/b');
    expect(window.location.pathname).toBe('/b');
    expect(nav.getLocation().pathname).toBe('/b');
    expect(listener).toHaveBeenCalled();
  });

  it.each([
    ['', '/p?q=1'],
    ['#y', '/p?q=1#y'],
    ['?z', '/p?z'],
    ['../s', '/s'],
  ])('navigate(%j) from /p?q=1#x goes to %s, pushed or replaced', (target, expected) => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    for (const replace of [false, true]) {
      window.history.replaceState(null, '', '/p?q=1#x');
      const nav = createHistoryNavigator();
      nav.navigate(target, { replace });
      const { hash, pathname, search } = nav.getLocation();
      expect(pathname + search + hash).toBe(expected);
      expect(window.location.href).toBe(window.location.origin + expected);
    }
  });

  it('reacts to popstate (back/forward) by notifying with the new location', () => {
    window.history.replaceState(null, '', '/');
    const nav = createHistoryNavigator();
    nav.navigate('/b');
    const listener = vi.fn();
    nav.subscribe(listener);
    window.history.replaceState(null, '', '/a');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(listener).toHaveBeenCalled();
    expect(nav.getLocation().pathname).toBe('/a');
  });
});

// `pushState` would throw a `SecurityError` for some of these and accept others the URL parser
// reads as a path; the navigator rejects all of them with one `TypeError` before calling it.
describe('createHistoryNavigator — targets on another origin', () => {
  const rejected = [
    '//evil.example/x',
    'https://evil.example/x',
    String.raw`/\evil.example/x`,
    String.raw`\\evil.example/x`,
    'javascript:alert(1)',
    'data:text/html,x',
    `blob:${window.location.origin}/0b6d7c0e`,
    `${window.location.protocol}//u:p@${window.location.host}/x`,
  ];

  for (const target of rejected) {
    for (const replace of [false, true]) {
      it(`${replace ? 'replace' : 'push'} ${JSON.stringify(target)} throws before touching history`, () => {
        window.history.replaceState(null, '', '/a');
        const nav = createHistoryNavigator();
        const stateBefore: unknown = window.history.state;
        const push = vi.spyOn(window.history, 'pushState');
        const replaceState = vi.spyOn(window.history, 'replaceState');
        const listener = vi.fn();
        nav.subscribe(listener);
        expect(() => nav.navigate(target, { replace })).toThrow(TypeError);
        expect(() => nav.createHref(target)).toThrow(TypeError);
        expect(push).not.toHaveBeenCalled();
        expect(replaceState).not.toHaveBeenCalled();
        expect(window.history.state).toBe(stateBefore);
        expect(listener).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe('/a');
        expect(nav.getLocation().pathname).toBe('/a');
      });
    }
  }

  it('names the origin the target resolves to', () => {
    const nav = createHistoryNavigator();
    expect(() => nav.navigate('//evil.example/x')).toThrow(
      `resolves to ${window.location.protocol}//evil.example, not the current origin`
    );
    expect(() => nav.navigate('javascript:alert(1)')).toThrow('resolves to a javascript: URL');
  });

  it('accepts an absolute URL on the current origin and ordinary paths', () => {
    window.history.replaceState(null, '', '/a/b');
    const nav = createHistoryNavigator();
    nav.navigate(`${window.location.origin}/same?q=1`);
    expect(nav.getLocation()).toMatchObject({ pathname: '/same', search: '?q=1' });
    for (const target of ['/abs', 'rel', '../up', '?q=2', '#frag']) {
      expect(() => nav.navigate(target)).not.toThrow();
    }
    expect(nav.createHref('/x?y#z')).toBe('/x?y#z');
  });
});

// A navigator's window listener must be removable.
describe('createHistoryNavigator dispose', () => {
  it('dispose() removes the popstate listener the navigator added', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const nav = createHistoryNavigator();
    const added = add.mock.calls.filter(([type]) => type === 'popstate');
    expect(added).toHaveLength(1);
    const listener = vi.fn();
    nav.subscribe(listener);
    nav.dispose();
    const removed = remove.mock.calls.filter(([type]) => type === 'popstate');
    expect(removed.map(([, handler]) => handler)).toEqual([added[0]![1]]);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(listener).not.toHaveBeenCalled();
  });
});

// `history.go()` converts its argument to an integer, and a delta of 0 reloads the document.
describe('createHistoryNavigator go', () => {
  it.each([0, 0.5, -0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'go(%s) leaves history alone',
    (delta) => {
      const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
      createHistoryNavigator().go(delta);
      expect(go).not.toHaveBeenCalled();
    }
  );

  it('passes on the whole steps of a delta', () => {
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
    createHistoryNavigator().go(-1.5);
    expect(go).toHaveBeenCalledExactlyOnceWith(-1);
  });
});
