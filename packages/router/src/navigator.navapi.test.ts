// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createNavigationApiNavigator } from './navigator.js';

function makeFakeNavigation(initialUrl: string) {
  const handlers: Record<string, ((e: unknown) => void)[]> = {};
  return {
    currentEntry: { url: initialUrl, key: 'k0', getState: () => null },
    entries: () => [{ url: initialUrl, key: 'k0', getState: () => null }],
    navigate: vi.fn((_url: string, _opts?: unknown) => {
      // emulate the platform firing currententrychange after a navigate
      (handlers['currententrychange'] ?? []).forEach((h) => h({}));
    }),
    traverseTo: vi.fn(),
    addEventListener: (type: string, cb: (e: unknown) => void) => {
      (handlers[type] ??= []).push(cb);
    },
    _fire: (type: string, e: unknown) => (handlers[type] ?? []).forEach((h) => h(e)),
  };
}

describe('createNavigationApiNavigator', () => {
  it('reads current location from the Navigation API entry', () => {
    const fake = makeFakeNavigation('https://app.test/workspaces/w1?x=1');
    const nav = createNavigationApiNavigator(fake as unknown as Navigation);
    expect(nav.getLocation().pathname).toBe('/workspaces/w1');
    expect(nav.getLocation().search).toBe('?x=1');
  });

  it('maps replace to history:"replace" and push to history:"push"', () => {
    const fake = makeFakeNavigation('https://app.test/a');
    const nav = createNavigationApiNavigator(fake as unknown as Navigation);
    nav.navigate('/b');
    expect(fake.navigate).toHaveBeenCalledWith('/b', expect.objectContaining({ history: 'push' }));
    nav.navigate('/c', { replace: true });
    expect(fake.navigate).toHaveBeenCalledWith(
      '/c',
      expect.objectContaining({ history: 'replace' })
    );
  });

  it('notifies subscribers on currententrychange (back/forward + programmatic)', () => {
    const fake = makeFakeNavigation('https://app.test/a');
    const nav = createNavigationApiNavigator(fake as unknown as Navigation);
    const listener = vi.fn();
    nav.subscribe(listener);
    fake._fire('currententrychange', {});
    expect(listener).toHaveBeenCalled();
  });

  it('does not intercept a reload, so location.reload() loads a new document', () => {
    const fake = makeFakeNavigation(`${window.location.origin}/a`);
    createNavigationApiNavigator(fake as unknown as Navigation);
    const navigateEvent = (navigationType: 'push' | 'reload') => ({
      canIntercept: true,
      destination: { url: `${window.location.origin}/a` },
      downloadRequest: null,
      formData: null,
      hashChange: false,
      intercept: vi.fn(),
      navigationType,
    });
    const reload = navigateEvent('reload');
    fake._fire('navigate', reload);
    expect(reload.intercept).not.toHaveBeenCalled();
    // The same event as a push stays a same-document (SPA) navigation.
    const push = navigateEvent('push');
    fake._fire('navigate', push);
    expect(push.intercept).toHaveBeenCalledTimes(1);
  });

  it('leaves a destination isDocumentNavigation names to the browser', () => {
    const fake = makeFakeNavigation(`${window.location.origin}/login`);
    createNavigationApiNavigator(fake as unknown as Navigation, {
      isDocumentNavigation: (url) => url.pathname.startsWith('/api/'),
    });
    const navigateTo = (path: string) => ({
      canIntercept: true,
      destination: { url: `${window.location.origin}${path}` },
      downloadRequest: null,
      formData: null,
      hashChange: false,
      intercept: vi.fn(),
      navigationType: 'push',
    });
    const start = navigateTo('/api/auth/start');
    fake._fire('navigate', start);
    expect(start.intercept).not.toHaveBeenCalled();
    const app = navigateTo('/workspaces/w');
    fake._fire('navigate', app);
    expect(app.intercept).toHaveBeenCalledTimes(1);
  });

  // `/login/link#token=…` -> `/login/link` (replace) is a document load unless intercepted,
  // because a URL without a fragment is never a fragment navigation. The standard reports
  // hashChange false for it; WebKit (Navigation.cpp, innerDispatchNavigateEvent) reports true and
  // leaves destination.sameDocument false. Trusting hashChange alone would let the load run.
  it.each([
    ['the standard', false],
    ['WebKit', true],
  ])(
    'keeps a navigation that drops the fragment in the SPA as %s reports it',
    (_engine, hashChange) => {
      const fake = makeFakeNavigation(`${window.location.origin}/login/link#token=abc`);
      createNavigationApiNavigator(fake as unknown as Navigation);
      const dropFragment = {
        canIntercept: true,
        destination: { sameDocument: false, url: `${window.location.origin}/login/link` },
        downloadRequest: null,
        formData: null,
        hashChange,
        intercept: vi.fn(),
        navigationType: 'replace',
      };
      fake._fire('navigate', dropFragment);
      expect(dropFragment.intercept).toHaveBeenCalledTimes(1);
    }
  );

  it('leaves a fragment navigation to the platform', () => {
    const fake = makeFakeNavigation(`${window.location.origin}/login/link`);
    createNavigationApiNavigator(fake as unknown as Navigation);
    const addFragment = {
      canIntercept: true,
      destination: { sameDocument: true, url: `${window.location.origin}/login/link#top` },
      downloadRequest: null,
      formData: null,
      hashChange: true,
      intercept: vi.fn(),
      navigationType: 'push',
    };
    fake._fire('navigate', addFragment);
    expect(addFragment.intercept).not.toHaveBeenCalled();
  });
});

// `navigation.navigate()` would load another origin's document for these; the navigator rejects
// them with a `TypeError` before calling it.
describe('createNavigationApiNavigator — targets on another origin', () => {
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
      it(`${replace ? 'replace' : 'push'} ${JSON.stringify(target)} throws before navigation.navigate`, () => {
        const fake = makeFakeNavigation(`${window.location.origin}/a`);
        const nav = createNavigationApiNavigator(fake as unknown as Navigation);
        const listener = vi.fn();
        nav.subscribe(listener);
        expect(() => nav.navigate(target, { replace })).toThrow(TypeError);
        expect(() => nav.createHref(target)).toThrow(TypeError);
        expect(fake.navigate).not.toHaveBeenCalled();
        expect(listener).not.toHaveBeenCalled();
      });
    }
  }

  it('names the origin the target resolves to', () => {
    const fake = makeFakeNavigation(`${window.location.origin}/a`);
    const nav = createNavigationApiNavigator(fake as unknown as Navigation);
    expect(() => nav.navigate('https://evil.example/x')).toThrow(
      'resolves to https://evil.example, not the current origin'
    );
  });

  it('accepts an absolute URL on the current origin and ordinary paths', () => {
    const fake = makeFakeNavigation(`${window.location.origin}/a/b`);
    const nav = createNavigationApiNavigator(fake as unknown as Navigation);
    const same = `${window.location.origin}/same?q=1`;
    const targets = [same, '/abs', 'rel', '../up', '?q=2', '#frag'];
    for (const target of targets) nav.navigate(target);
    expect(fake.navigate.mock.calls.map(([url]) => url)).toEqual(targets);
    expect(nav.createHref('/x?y#z')).toBe('/x?y#z');
  });
});

// Every listener the navigator adds to the Navigation object must be removable.
describe('createNavigationApiNavigator dispose', () => {
  it('dispose() removes the currententrychange and navigate listeners', () => {
    const target = new EventTarget();
    const fake = Object.assign(target, {
      currentEntry: { url: 'https://app.test/a', key: 'k0', getState: () => null },
    });
    const add = vi.spyOn(target, 'addEventListener');
    const remove = vi.spyOn(target, 'removeEventListener');
    const nav = createNavigationApiNavigator(fake as unknown as Navigation);
    const listener = vi.fn();
    nav.subscribe(listener);
    nav.dispose();
    const pairs = (calls: unknown[][]) => calls.map(([type, handler]) => [type, handler]);
    expect(pairs(add.mock.calls)).toHaveLength(2);
    expect(pairs(remove.mock.calls)).toEqual(pairs(add.mock.calls));
    target.dispatchEvent(new Event('currententrychange'));
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('createNavigationApiNavigator go', () => {
  it.each([0, 0.5, -0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'go(%s) leaves history alone',
    (delta) => {
      const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
      const fake = makeFakeNavigation(`${window.location.origin}/a`);
      createNavigationApiNavigator(fake as unknown as Navigation).go(delta);
      expect(go).not.toHaveBeenCalled();
      go.mockRestore();
    }
  );
});
