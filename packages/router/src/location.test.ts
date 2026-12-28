import { describe, expect, it } from 'vitest';
import { parsePath, createPath, joinPaths, stripBasename, resolveTo } from './location.js';

describe('parsePath', () => {
  it('splits pathname, search, hash', () => {
    expect(parsePath('/a/b?x=1#h')).toEqual({ pathname: '/a/b', search: '?x=1', hash: '#h' });
  });
  it('defaults missing parts to empty strings', () => {
    expect(parsePath('/a')).toEqual({ pathname: '/a', search: '', hash: '' });
  });
});

describe('createPath', () => {
  it('round-trips with parsePath', () => {
    expect(createPath(parsePath('/a/b?x=1#h'))).toBe('/a/b?x=1#h');
  });
  it('omits empty search/hash', () => {
    expect(createPath({ pathname: '/a' })).toBe('/a');
  });
});

describe('joinPaths', () => {
  it('joins and collapses duplicate slashes', () => {
    expect(joinPaths(['/workspaces/abc', '/projects'])).toBe('/workspaces/abc/projects');
    expect(joinPaths(['/', 'projects'])).toBe('/projects');
  });
});

describe('stripBasename', () => {
  it('returns pathname unchanged when basename is /', () => {
    expect(stripBasename('/workspaces/abc', '/')).toBe('/workspaces/abc');
  });
  it('strips the basename prefix and keeps a leading slash', () => {
    expect(stripBasename('/workspaces/abc/projects', '/workspaces/abc')).toBe('/projects');
  });
  it('returns / when pathname equals basename', () => {
    expect(stripBasename('/workspaces/abc', '/workspaces/abc')).toBe('/');
  });
  it('does not strip when basename is a prefix of a different segment', () => {
    expect(stripBasename('/workspaces/abcxyz', '/workspaces/abc')).toBe('/workspaces/abcxyz');
  });
  it('strips a basename written with a trailing slash, as `<base href>` is', () => {
    expect(stripBasename('/app/x', '/app/')).toBe('/x');
    expect(stripBasename('/app/', '/app/')).toBe('/');
    expect(stripBasename('/app', '/app/')).toBe('/');
    expect(stripBasename('/appx/y', '/app/')).toBe('/appx/y');
  });
});

describe('resolveTo', () => {
  it('passes absolute paths through (with search/hash)', () => {
    expect(resolveTo('/login', '/workspaces/abc')).toBe('/login');
    expect(resolveTo({ pathname: '/x', search: '?a=1' }, '/here')).toBe('/x?a=1');
  });
  it('resolves a relative segment against fromPathname', () => {
    expect(resolveTo('tasks', '/workspaces/abc/projects/p')).toBe(
      '/workspaces/abc/projects/p/tasks'
    );
  });
  it('throws for a result a browser would read as another host', () => {
    expect(() => resolveTo('//evil.example/x', '/here')).toThrow(TypeError);
    expect(() => resolveTo(String.raw`/\evil.example/x`, '/here')).toThrow(TypeError);
    expect(() => resolveTo({ pathname: '//evil.example/x' }, '/here')).toThrow(TypeError);
    expect(() => resolveTo(String.raw`\evil.example/x`, '/')).toThrow(TypeError);
    expect(() => resolveTo('', '//evil.example/x')).toThrow(TypeError);
  });
});
