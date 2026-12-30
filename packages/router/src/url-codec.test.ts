import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createMemoryNavigator } from './navigator.js';
import { bindUrlCodec, urlCodec, type UrlStateNavigator } from './url-codec.js';

interface SampleState {
  q: string | null;
  view: 'board' | 'list';
}

const text = z.string().trim().min(1).nullable().catch(null);

const sampleCodec = urlCodec<SampleState>({
  q: { key: 'q', schema: text, encode: (value) => value, samples: [null, 'sample'] },
  view: {
    key: 'view',
    schema: z.enum(['list', 'board']).catch('list'),
    encode: (view) => (view === 'list' ? null : view),
    samples: ['list', 'board'],
  },
});

function memoryNavigator(initial: { hash?: string; pathname: string; search: string }) {
  const navigate = vi.fn();
  const navigator: UrlStateNavigator = {
    getLocation: () => ({
      hash: initial.hash ?? '',
      key: 'k',
      pathname: initial.pathname,
      search: initial.search,
      state: null,
    }),
    navigate,
  };
  return { navigate, navigator };
}

describe('urlCodec', () => {
  it('decodes known keys and reports the owned key set', () => {
    expect(sampleCodec.keys).toEqual(['q', 'view']);
    expect(sampleCodec.parse('?view=board&q=hello').state).toEqual({ q: 'hello', view: 'board' });
  });

  it('decodes hostile input totally, falling back to the schema default', () => {
    expect(sampleCodec.parse('?view=DROP+TABLE&q=%20%20').state).toEqual({ q: null, view: 'list' });
    expect(sampleCodec.parse('').state).toEqual({ q: null, view: 'list' });
  });

  it('canonicalizes by omitting defaults and reports whether the URL changed', () => {
    const canonical = sampleCodec.parse('?view=board');
    expect(canonical.hasCanonicalChanges).toBe(false);

    const noisy = sampleCodec.parse('?view=nonsense&q=+padded+');
    expect(noisy.hasCanonicalChanges).toBe(true);
    expect(noisy.canonicalSearchParams.toString()).toBe('q=padded');
  });

  it('preserves foreign params through both directions', () => {
    const parsed = sampleCodec.parse('?cursor=abc&view=board');
    expect(parsed.canonicalSearchParams.get('cursor')).toBe('abc');

    const written = sampleCodec.serialize({ q: null, view: 'list' }, 'cursor=abc&view=board');
    expect(written.toString()).toBe('cursor=abc');
  });

  it('patches one field without disturbing the others', () => {
    const patched = sampleCodec.patch({ q: 'later' }, 'view=board&cursor=abc');
    expect(patched.get('view')).toBe('board');
    expect(patched.get('cursor')).toBe('abc');
    expect(patched.get('q')).toBe('later');
  });

  it('never mutates the params object it was given', () => {
    const base = new URLSearchParams('view=board');
    sampleCodec.patch({ view: 'list' }, base);
    sampleCodec.serialize({ q: 'x', view: 'list' }, base);
    expect(base.toString()).toBe('view=board');
  });

  it('normalizes a state to its canonical fixed point', () => {
    expect(sampleCodec.canonicalize({ q: '  spaced  ', view: 'board' })).toEqual({
      q: 'spaced',
      view: 'board',
    });
  });

  it('builds hrefs without hand-concatenated query strings', () => {
    expect(sampleCodec.href('/audit', { q: 'a b', view: 'list' })).toBe('/audit?q=a+b');
    expect(sampleCodec.href('/audit', { q: null, view: 'list' })).toBe('/audit');
  });

  it('enumerates the product of its field samples in declaration order', () => {
    expect(sampleCodec.enumerate()).toEqual([
      { q: null, view: 'list' },
      { q: null, view: 'board' },
      { q: 'sample', view: 'list' },
      { q: 'sample', view: 'board' },
    ]);
  });
});

describe('bindUrlCodec', () => {
  it('reads the current location', () => {
    const { navigator } = memoryNavigator({ pathname: '/x', search: '?view=board' });
    expect(bindUrlCodec(sampleCodec, navigator).read()).toEqual({ q: null, view: 'board' });
  });

  it('updates one field, preserving pathname, hash and foreign params', () => {
    const { navigate, navigator } = memoryNavigator({
      hash: '#top',
      pathname: '/x',
      search: '?cursor=abc',
    });
    bindUrlCodec(sampleCodec, navigator).update({ view: 'board' }, { replace: true });
    expect(navigate).toHaveBeenCalledWith('/x?cursor=abc&view=board#top', {
      replace: true,
      scroll: 'preserve',
      state: null,
    });
  });

  it('pushes by default and replaces only when asked', () => {
    const { navigate, navigator } = memoryNavigator({ pathname: '/x', search: '' });
    bindUrlCodec(sampleCodec, navigator).update({ view: 'board' });
    expect(navigate).toHaveBeenCalledWith('/x?view=board', {
      replace: false,
      scroll: 'auto',
    });
  });

  it('passes an explicit scroll option through, over the default of a push or a replace', () => {
    const { navigate, navigator } = memoryNavigator({ pathname: '/x', search: '' });
    const bound = bindUrlCodec(sampleCodec, navigator);
    bound.update({ view: 'board' }, { scroll: 'preserve' });
    bound.update({ view: 'board' }, { replace: true, scroll: 'auto' });
    expect(navigate.mock.calls.map(([, opts]) => opts)).toEqual([
      { replace: false, scroll: 'preserve' },
      { replace: true, scroll: 'auto', state: null },
    ]);
  });

  it('canonicalizes a non-canonical URL exactly once', () => {
    const noisy = memoryNavigator({ pathname: '/x', search: '?view=bogus' });
    expect(bindUrlCodec(sampleCodec, noisy.navigator).canonicalize()).toBe(true);
    expect(noisy.navigate).toHaveBeenCalledWith('/x', {
      replace: true,
      scroll: 'preserve',
      state: null,
    });

    const clean = memoryNavigator({ pathname: '/x', search: '?view=board' });
    expect(bindUrlCodec(sampleCodec, clean.navigator).canonicalize()).toBe(false);
    expect(clean.navigate).not.toHaveBeenCalled();
  });

  it("keeps the entry's state on canonicalize and replace, and starts a push without it", () => {
    const navigator = createMemoryNavigator();
    const bound = bindUrlCodec(sampleCodec, navigator);
    navigator.navigate('/x?view=bogus', { state: { keep: 1 } });

    expect(bound.canonicalize()).toBe(true);
    expect(navigator.getLocation().state).toEqual({ keep: 1 });
    bound.update({ view: 'board' }, { replace: true });
    expect(navigator.getLocation().state).toEqual({ keep: 1 });
    bound.update({ q: 'next' });
    expect(navigator.getLocation().state).toBeNull();
  });
});

describe('repeated query keys', () => {
  const status = z.array(z.enum(['open', 'closed'])).catch([]);
  const multiCodec = urlCodec<{ status: Array<'open' | 'closed'> }>({
    status: {
      key: 'status',
      multiple: true,
      schema: status,
      encode: (values) => values,
      samples: [[], ['open', 'closed']],
    },
  });

  it('?k=a&k=b round-trips through parse/serialize for a multi-value field', () => {
    const parsed = multiCodec.parse('?status=open&status=closed');
    expect(parsed.state).toEqual({ status: ['open', 'closed'] });
    expect(parsed.hasCanonicalChanges).toBe(false);
    expect(multiCodec.serialize(parsed.state).toString()).toBe('status=open&status=closed');
    expect(multiCodec.parse('').state).toEqual({ status: [] });
    expect(multiCodec.parse('?status=open&status=bogus').state).toEqual({ status: [] });
  });

  it('canonicalize() leaves repeated values of a single-valued key alone', () => {
    const { navigate, navigator } = memoryNavigator({
      pathname: '/tasks',
      search: '?q=1&q=2&view=board&view=list',
    });
    expect(bindUrlCodec(sampleCodec, navigator).canonicalize()).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    const parsed = sampleCodec.parse('?q=1&q=2&view=nonsense');
    expect(parsed.canonicalSearchParams.getAll('q')).toEqual(['1', '2']);
    expect(parsed.canonicalSearchParams.has('view')).toBe(false);
  });

  it('canonicalize() preserves repeated values end to end on a real navigator', () => {
    const nav = createMemoryNavigator(['/tasks?status=open&status=closed']);
    expect(bindUrlCodec(multiCodec, nav).canonicalize()).toBe(false);
    const single = urlCodec<{ status: string }>({
      status: {
        key: 'status',
        schema: z
          .string()
          .nullable()
          .transform((v) => v ?? '')
          .catch(''),
        encode: (v) => (v === '' ? null : v),
        samples: [''],
      },
    });
    bindUrlCodec(single, nav).canonicalize();
    expect(new URLSearchParams(nav.getLocation().search).getAll('status')).toEqual([
      'open',
      'closed',
    ]);
  });

  const single = urlCodec<{ page: number; status: 'all' | 'closed' | 'open' }>({
    page: {
      key: 'page',
      schema: z.coerce.number().int().min(1).catch(1),
      encode: (page) => (page === 1 ? null : String(page)),
      samples: [1, 2],
    },
    status: {
      key: 'status',
      schema: z.enum(['all', 'closed', 'open']).catch('all'),
      encode: (value) => (value === 'all' ? null : value),
      samples: ['all', 'open'],
    },
  });
  const REPEATED = 'status=open&status=closed&x=1';

  it('patch() leaves the repeated values of a key it does not name alone', () => {
    expect(single.patch({ page: 2 }, REPEATED).toString()).toBe(`${REPEATED}&page=2`);
    expect(single.patch({}, REPEATED).toString()).toBe(REPEATED);
  });

  it.each([
    ['removes them for the default', 'all', 'x=1'],
    ['replaces them with another value', 'closed', 'status=closed&x=1'],
    ['replaces them with the value of the first one', 'open', 'status=open&x=1'],
  ] as const)('patch() of the repeated key itself %s', (_what, status, expected) => {
    expect(single.patch({ status }, REPEATED).toString()).toBe(expected);
  });

  it('patch() still writes the other fields it does not name in canonical form', () => {
    expect(single.patch({ page: 2 }, 'status=bogus&x=1').toString()).toBe('x=1&page=2');
  });

  it('update() changes the key it names and keeps the repeated values of another', () => {
    const nav = createMemoryNavigator([`/t?${REPEATED}#frag`]);
    const bound = bindUrlCodec(single, nav);
    bound.update({ page: 2 });
    expect(nav.getLocation()).toMatchObject({ hash: '#frag', search: `?${REPEATED}&page=2` });
    bound.update({ status: 'open' });
    expect(nav.getLocation().search).toBe('?status=open&x=1&page=2');
  });

  it('serialize() and href() take a whole state, so they replace the repeated values of every key', () => {
    const { state } = single.parse(REPEATED);
    expect(single.serialize(state, REPEATED).toString()).toBe('status=open&x=1');
    expect(single.href('/t', state, REPEATED)).toBe('/t?status=open&x=1');
  });
});

// A schema that is not total over `null` still decodes to a value of its declared type.
describe('urlCodec — schema that rejects an absent key', () => {
  interface S {
    q: string;
  }

  it('decodes an absent or rejected key to a value of the declared type', () => {
    const codec = urlCodec<S>({
      q: { encode: (v) => v, key: 'q', samples: ['a'], schema: z.string().min(1) },
    });
    const absent: string = codec.parse('').state.q;
    expect(absent).toBe('a');
    expect(codec.parse('q=').state.q).toBe('a');
    expect(codec.parse('q=b').state.q).toBe('b');
  });

  it('a field with no value to decode to fails at definition', () => {
    expect(() =>
      urlCodec<S>({ q: { encode: (v) => v, key: 'q', samples: [], schema: z.string() } })
    ).toThrow(/rejects an absent key and it lists no samples/);
  });
});

// On `https://app.example//x?page=3` the browser reports the pathname `//x`, which as a navigation
// target would name the host `x`.
describe('bindUrlCodec on a pathname that starts with two slashes', () => {
  it.each(['update', 'canonicalize'] as const)('%s() keeps the path', (method) => {
    const { navigate, navigator } = memoryNavigator({
      pathname: '//x',
      search: '?view=nonsense&cursor=abc',
      hash: '#h',
    });
    const bound = bindUrlCodec(sampleCodec, navigator);
    if (method === 'update') bound.update({ view: 'board' });
    else bound.canonicalize();
    const target = new URL(navigate.mock.calls[0]![0] as string, 'https://app.example/');
    expect(target.host).toBe('app.example');
    expect(target.pathname).toBe('//x');
    expect(target.searchParams.get('cursor')).toBe('abc');
    expect(target.searchParams.get('view')).toBe(method === 'update' ? 'board' : null);
    expect(target.hash).toBe('#h');
  });
});
