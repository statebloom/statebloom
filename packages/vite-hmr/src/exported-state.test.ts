// Which exports of a component module count as module-scope state. The dev server's reaction (a full
// reload) is covered against real Vite in vite-hmr-boundary.test.ts.
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';
import { exportedState } from './exported-state.js';

const VIEW = `const X = defineView({ tag: 'x-y', state: () => ({}), template: () => null });`;
const stateOf = (code: string): string[] =>
  exportedState(parseSync('module.js', `${code}\n${VIEW}`).program);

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
});
