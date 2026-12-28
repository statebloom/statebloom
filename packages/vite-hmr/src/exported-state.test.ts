// Which exports of a component module count as module-scope state. The dev server's reaction (a full
// reload) is covered against real Vite in vite-hmr-boundary.test.ts.
import { parseSync, type ESTree } from 'vite';
import { describe, expect, it } from 'vitest';
import { exportedState } from './exported-state.js';

const VIEW = `const X = defineView({ tag: 'x-y', state: () => ({}), template: () => null });`;
const stateOf = (code: string, file = 'module.js'): string[] =>
  exportedState(parseSync(file, `${code}\n${VIEW}`).program);

describe('exportedState', () => {
  it.each([
    ['a signal', 'export const count = signal(0);', ['count']],
    ['a store', 'export const store = createLocalStore({ signalFactory: signal });', ['store']],
    ['an instance', 'export const cache = new Map();', ['cache']],
    ['a mutable object', 'export const session = { user: null };', ['session']],
    ['a reassignable binding', 'export let n = 0; export const inc = () => ++n;', ['n', 'inc']],
    ['a list export under another name', 'const count = signal(0); export { count as c };', ['c']],
    ['a destructured store', 'export const { store, todo: item } = create();', ['store', 'item']],
    ['a default export', 'const store = create(); export default store;', ['default']],
    ['an alias', 'const a = signal(0); export const b = a;', ['b']],
    ['a member of local state', 'const a = create(); export const b = a.b;', ['b']],
    [
      'a function over private state',
      'const n = signal(0); function bump() { n.set(1); } export function inc() { bump(); }',
      ['inc'],
    ],
    ['a class with static state', 'export class A { static all = new Set(); }', ['A']],
  ])('names %s', (_what, code, names) => {
    expect(stateOf(code)).toEqual(names);
  });

  it.each([
    ['the component', 'export { X };'],
    ['the component as the default export', 'export default X;'],
    ['a tag', `export const TAG = 'x-y';`],
    [
      'a tag built from an imported prefix',
      `import { P } from './p'; export const T = \`\${P}-y\`;`,
    ],
    ['numbers and joined strings', `export const A = -1; export const B = 'x-' + A;`],
    ['a function', 'export function format(n) { return n.count; } const count = signal(0);'],
    ['a class', 'export class A { all = new Set(); }'],
    ['state of another module', `import { s } from './s'; export { s }; export const t = s.t;`],
    ['a re-export', `export { count } from './count'; export * from './more';`],
    ['private state', 'const count = signal(0);'],
  ])('ignores %s', (_what, code) => {
    expect(stateOf(code)).toEqual([]);
  });

  it.each([
    ['an interface', 'export interface Props { n: number }'],
    ['a type alias', 'export type Props = { n: number };'],
    ['a default interface', 'export default interface Props { n: number }'],
    ['an ambient constant', 'export declare const x: number;'],
    [
      'a function that uses an ambient constant',
      'declare const DEV: boolean; export const f = () => DEV;',
    ],
    [
      'the overloads of a function',
      'export function f(a: string): void; export function f(a: any) {}',
    ],
  ])('ignores %s in TypeScript', (_what, code) => {
    expect(stateOf(code, 'module.ts')).toEqual([]);
  });

  it('names state beside a type, and an enum, in TypeScript', () => {
    const code =
      'export interface Props { n: number } export const n = signal(0); export enum E { A }';
    expect(stateOf(code, 'module.ts')).toEqual(['n', 'E']);
  });

  // Each helper calls the next `degree` ones, so the paths through the call graph are too many to walk.
  it.each([
    ['24 helpers that each call the next two', 24, 2],
    ['30 helpers that all call each other', 30, 29],
  ])('reads each function once in a module of %s', (_what, count, degree) => {
    const helpers = Array.from({ length: count }, (_, i) => {
      const calls = Array.from({ length: degree }, (_, k) => `parse${(i + k + 1) % count}(t)`);
      return `export function parse${i}(t) { return ${calls.join(' || ')}; }`;
    });
    const { program } = parseSync('module.js', `${helpers.join('\n')}\n${VIEW}`);
    let reads = 0;
    for (const statement of program.body) {
      if (statement.type !== 'ExportNamedDeclaration') continue;
      const helper = statement.declaration as ESTree.Function;
      const { body } = helper;
      Object.defineProperty(helper, 'body', {
        enumerable: true,
        get() {
          reads += 1;
          if (reads > count) throw new Error('read a function again');
          return body;
        },
      });
    }
    expect(exportedState(program)).toEqual([]);
    expect(reads).toBe(count);
  });

  it('names every function of a cycle that reaches state', () => {
    const cycle =
      'const n = signal(0); export function a() { b(); } export function b() { c(); a(); } ' +
      'export function c() { a(); n(); } export function d() {}';
    expect(stateOf(cycle)).toEqual(['a', 'b', 'c']);
  });
});
