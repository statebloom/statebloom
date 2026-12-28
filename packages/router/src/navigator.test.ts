import { describe, expect, it, vi } from 'vitest';
import { createMemoryNavigator } from './navigator.js';

describe('createMemoryNavigator', () => {
  it('starts at the initial entry', () => {
    const nav = createMemoryNavigator(['/workspaces/w1?x=1']);
    expect(nav.getLocation().pathname).toBe('/workspaces/w1');
    expect(nav.getLocation().search).toBe('?x=1');
  });

  it('push grows the stack; replace does not (back-button hygiene)', () => {
    const nav = createMemoryNavigator(['/a']);
    nav.navigate('/b');
    expect(nav._entries().length).toBe(2);
    nav.navigate('/c', { replace: true });
    expect(nav._entries().length).toBe(2);
    expect(nav.getLocation().pathname).toBe('/c');
  });

  it('go(-1) restores the prior location and go(+1) returns', () => {
    const nav = createMemoryNavigator(['/a']);
    nav.navigate('/b');
    nav.go(-1);
    expect(nav.getLocation().pathname).toBe('/a');
    nav.go(1);
    expect(nav.getLocation().pathname).toBe('/b');
  });

  it('notifies subscribers on navigate and go', () => {
    const nav = createMemoryNavigator(['/a']);
    const listener = vi.fn();
    const unsub = nav.subscribe(listener);
    nav.navigate('/b');
    nav.go(-1);
    expect(listener).toHaveBeenCalledTimes(2);
    unsub();
    nav.navigate('/c');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

// Destinations resolve against the current entry exactly as the URL standard (and so the
// History/Navigation API navigators, which hand the target to the browser) resolves them. The
// expectations below are literal values from that standard; the table is also cross-checked against
// `new URL` so a typo in a row cannot pin the wrong answer.
// The same contract is documented in the README's "Resolving a navigation target".
describe('createMemoryNavigator — URL resolution against the current entry', () => {
  const initial = '/projects/one?q=old#intro';
  const table: ReadonlyArray<{
    readonly expected: { hash: string; pathname: string; search: string };
    readonly initial?: string;
    readonly target: string;
  }> = [
    { target: '?q=new', expected: { pathname: '/projects/one', search: '?q=new', hash: '' } },
    {
      target: '#section',
      expected: { pathname: '/projects/one', search: '?q=old', hash: '#section' },
    },
    { target: '../sibling', expected: { pathname: '/sibling', search: '', hash: '' } },
    { target: 'two', expected: { pathname: '/projects/two', search: '', hash: '' } },
    { target: './two?x=1#h', expected: { pathname: '/projects/two', search: '?x=1', hash: '#h' } },
    { target: '../../../up', expected: { pathname: '/up', search: '', hash: '' } },
    { target: '/abs/./a/../b', expected: { pathname: '/abs/b', search: '', hash: '' } },
    { target: '', expected: { pathname: '/projects/one', search: '?q=old', hash: '' } },
    { target: '#', expected: { pathname: '/projects/one', search: '?q=old', hash: '' } },
    { target: '?', expected: { pathname: '/projects/one', search: '', hash: '' } },
    // A trailing-slash base keeps its last segment: a directory, not a file.
    {
      initial: '/projects/one/',
      target: 'two',
      expected: { pathname: '/projects/one/two', search: '', hash: '' },
    },
    {
      initial: '/projects/one/',
      target: '../two',
      expected: { pathname: '/projects/two', search: '', hash: '' },
    },
    {
      initial: '/projects/one/?q=old',
      target: '?q=new',
      expected: { pathname: '/projects/one/', search: '?q=new', hash: '' },
    },
  ];

  for (const row of table) {
    const from = row.initial ?? initial;
    for (const replace of [false, true]) {
      it(`${replace ? 'replace' : 'push'} ${JSON.stringify(row.target)} from ${from}`, () => {
        const nav = createMemoryNavigator([from]);
        nav.navigate(row.target, { replace });
        const { pathname, search, hash } = nav.getLocation();
        expect({ pathname, search, hash }).toEqual(row.expected);
        const control = new URL(row.target, `https://example.test${from}`);
        expect(row.expected).toEqual({
          pathname: control.pathname,
          search: control.search,
          hash: control.hash,
        });
      });
    }
  }

  it('resolves against the current entry after back, not the newest one', () => {
    const nav = createMemoryNavigator(['/a/b']);
    nav.navigate('/c/d');
    nav.go(-1);
    nav.navigate('e');
    expect(nav.getLocation().pathname).toBe('/a/e');
    expect(nav._entries().map((e) => e.pathname)).toEqual(['/a/b', '/a/e']);
  });

  it('initial entries are resolved too, against the root', () => {
    const nav = createMemoryNavigator(['/a/../b', 'c?x=1']);
    expect(nav._entries().map((e) => e.pathname)).toEqual(['/b', '/c']);
    expect(nav.getLocation().search).toBe('?x=1');
  });

  it('never reads window or document', () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');
    const nav = createMemoryNavigator(['/a/b']);
    expect(() => nav.navigate('../x?y#z')).not.toThrow();
    expect(nav.getLocation()).toMatchObject({ pathname: '/x', search: '?y', hash: '#z' });
  });

  it('absolute paths keep their state, truncate forward entries and notify subscribers', () => {
    const nav = createMemoryNavigator(['/a']);
    const seen: string[] = [];
    nav.subscribe(() => seen.push(nav.getLocation().pathname));
    nav.navigate('/b', { state: { n: 1 } });
    nav.navigate('/c');
    expect(nav.getLocation().state).toBeNull();
    nav.go(-2);
    expect(nav.getLocation().pathname).toBe('/a');
    nav.navigate('/d', { state: { n: 2 } });
    expect(nav._entries().map((e) => e.pathname)).toEqual(['/a', '/d']);
    expect(nav.getLocation().state).toEqual({ n: 2 });
    nav.go(1);
    expect(nav.getLocation().pathname).toBe('/d');
    nav.navigate('/e', { replace: true });
    expect(nav._entries().map((e) => e.pathname)).toEqual(['/a', '/e']);
    expect(seen).toEqual(['/b', '/c', '/a', '/d', '/e']);
  });

  it('stores state as a clone and rejects an uncloneable one without navigating', () => {
    const nav = createMemoryNavigator(['/a']);
    const state = { filters: ['open'] };
    nav.navigate('/b', { state });
    state.filters.push('closed');
    expect(nav.getLocation().state).toEqual({ filters: ['open'] });

    expect(() => nav.navigate('/c', { state: { onDone: () => {} } })).toThrow(
      expect.objectContaining({ name: 'DataCloneError' })
    );
    expect(nav.getLocation().pathname).toBe('/b');
    expect(nav._entries()).toHaveLength(2);
  });

  it('each navigation mints a fresh key', () => {
    const nav = createMemoryNavigator(['/a']);
    const first = nav.getLocation().key;
    nav.navigate('?x=1', { replace: true });
    expect(nav.getLocation().key).not.toBe(first);
  });
});

// The memory navigator's origin is `http://memory.invalid`. A target on any other origin throws the
// same `TypeError` the History and Navigation API navigators throw, so a test sees what a browser
// app does instead of a silently same-origin path.
describe('createMemoryNavigator — targets on another origin', () => {
  const rejected: ReadonlyArray<readonly [target: string, destination: string]> = [
    ['//evil.example/x', 'http://evil.example'],
    ['https://evil.example/x', 'https://evil.example'],
    [String.raw`/\evil.example/x`, 'http://evil.example'],
    [String.raw`\\evil.example/x`, 'http://evil.example'],
    ['javascript:alert(1)', 'a javascript: URL'],
    ['data:text/html,x', 'a data: URL'],
    ['blob:http://memory.invalid/0b6d7c0e', 'a blob: URL'],
  ];

  for (const [target, destination] of rejected) {
    for (const replace of [false, true]) {
      it(`${replace ? 'replace' : 'push'} ${JSON.stringify(target)} throws and changes nothing`, () => {
        const nav = createMemoryNavigator(['/a', '/b'], 0);
        const listener = vi.fn();
        nav.subscribe(listener);
        const before = nav._entries().slice();
        expect(() => nav.navigate(target, { replace })).toThrow(
          new TypeError(
            `Router navigation target resolves to ${destination}, not the current origin. The ` +
              'router navigates within the app only; leave the site with location.assign() or a ' +
              'plain link.'
          )
        );
        expect(nav._entries()).toEqual(before);
        expect(nav._index()).toBe(0);
        expect(listener).not.toHaveBeenCalled();
      });
    }

    it(`createHref and an initial entry reject ${JSON.stringify(target)}`, () => {
      expect(() => createMemoryNavigator(['/a']).createHref(target)).toThrow(TypeError);
      expect(() => createMemoryNavigator([target])).toThrow(TypeError);
    });
  }

  // Credentials are not part of the origin, so these have the navigator's own.
  for (const credentials of ['u:p', 'u']) {
    const target = `http://${credentials}@memory.invalid/z`;
    it(`rejects ${JSON.stringify(target)} and changes nothing`, () => {
      const nav = createMemoryNavigator(['/a']);
      const before = nav._entries().slice();
      for (const replace of [false, true]) {
        expect(() => nav.navigate(target, { replace })).toThrow(TypeError);
      }
      expect(() => nav.createHref(target)).toThrow(TypeError);
      expect(() => createMemoryNavigator([target])).toThrow(TypeError);
      expect(nav._entries()).toEqual(before);
    });
  }

  it('names the origin without the credentials in the target', () => {
    const nav = createMemoryNavigator(['/a']);
    expect(() => nav.navigate('https://user:secret@evil.example/x')).toThrow(
      /resolves to https:\/\/evil\.example, not/
    );
    expect(() => nav.navigate('https://user:secret@evil.example/x')).not.toThrow(/secret/);
  });

  it('accepts an absolute URL on its own origin and ordinary paths', () => {
    const nav = createMemoryNavigator(['/a/b']);
    nav.navigate('http://memory.invalid/same?q=1#h');
    expect(nav.getLocation()).toMatchObject({ pathname: '/same', search: '?q=1', hash: '#h' });
    for (const target of ['/abs', 'rel', '../up', '?q=2', '#frag']) {
      expect(() => nav.navigate(target)).not.toThrow();
    }
    expect(nav.createHref('/x?y#z')).toBe('/x?y#z');
  });
});

describe('createMemoryNavigator go', () => {
  it.each([0, 0.5, -0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'go(%s) stays on the current entry',
    (delta) => {
      const nav = createMemoryNavigator(['/a', '/b', '/c'], 1);
      const listener = vi.fn();
      nav.subscribe(listener);
      nav.go(delta);
      expect(nav.getLocation().pathname).toBe('/b');
      expect(listener).not.toHaveBeenCalled();
    }
  );

  it('moves by the whole steps of a delta', () => {
    const nav = createMemoryNavigator(['/a', '/b', '/c'], 1);
    nav.go(-1.5);
    expect(nav.getLocation().pathname).toBe('/a');
  });
});
