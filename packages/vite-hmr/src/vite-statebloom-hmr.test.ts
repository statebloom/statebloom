// Real Vite HMR does not run here (see vite-hmr-boundary.test.ts for that), so this tests the
// plugin's pure transform (`injectDefineViewHmr`) — which module sources get the
// `import.meta.hot.accept` + install wiring injected, and which are left untouched — and the
// `statebloomDefineViewHmr()` plugin object's shape (dev-only, no production escape hatch).
//
// What this suite does not prove: the actual compatible-swap / incompatible-fallback /
// syntax-recovery semantics — those are `applyDefineViewHotUpdate`'s contract, covered by
// `packages/view/src/define-view-hmr.test.ts`. Duplicating that here would test the same logic
// twice through two different seams for no added confidence.
import { describe, expect, it } from 'vitest';
import { statebloomDefineViewHmr, injectDefineViewHmr } from './vite-statebloom-hmr.js';

const DEFINEVIEW_MODULE = `import { defineView, html, signal } from '@statebloom/view';
defineView({ tag: 'my-widget', state: () => ({ n: signal(0) }), template: ({ n }) => html\`\${n()}\` });`;

describe('injectDefineViewHmr', () => {
  it('injects the install call and the accept handler into a module that calls defineView', () => {
    const out = injectDefineViewHmr(DEFINEVIEW_MODULE, '/app/src/my-widget.ts');
    expect(out).not.toBeNull();
    // Install runs before the module body (the runtime hook must be set before the defineView call).
    expect(out).toContain(
      "import { installDefineViewHotReload as __statebloomInstallHmr, acceptDefineViewHotReload as __statebloomAcceptHmr } from '@statebloom/view/dev';"
    );
    expect(out).toContain('__statebloomInstallHmr();');
    // Accept handler is appended, and it must be below the original defineView call.
    // The literal `import.meta.hot.accept(` is what makes Vite treat the module as an HMR boundary.
    expect(out).toContain(
      'if (import.meta.hot) { import.meta.hot.accept(); __statebloomAcceptHmr(import.meta.hot); }'
    );
    expect(out!.indexOf('__statebloomInstallHmr();')).toBeLessThan(out!.indexOf('defineView('));
    expect(out!.indexOf('defineView(')).toBeLessThan(out!.indexOf('__statebloomAcceptHmr('));
  });

  it('keeps every line of the module on its line number', () => {
    const out = injectDefineViewHmr(DEFINEVIEW_MODULE, '/app/src/my-widget.ts')!.split('\n');
    const source = DEFINEVIEW_MODULE.split('\n');
    source.forEach((line, index) => expect(out[index]!.endsWith(line)).toBe(true));
  });

  it('installs the hook but adds no self-accept footer to a factory module (defineView inside a function)', () => {
    const factory = `import { defineView, html } from '@statebloom/view';
export function defineX() {
  return defineView({ tag: 'x-el', state: () => ({}), template: () => html\`x\` });
}`;
    const out = injectDefineViewHmr(factory, '/app/src/x.ts');
    expect(out).toContain('__statebloomInstallHmr();');
    expect(out).not.toContain('import.meta.hot');
  });

  it('adds no self-accept footer to a module that also exports module-scope state', () => {
    const out = injectDefineViewHmr(
      `${DEFINEVIEW_MODULE}\nexport const count = signal(0);`,
      '/app/src/my-widget.ts'
    );
    expect(out).toContain('__statebloomInstallHmr();');
    expect(out).not.toContain('import.meta.hot');
  });

  it('leaves a module that does not call defineView untouched', () => {
    const src = `import { createLocalStore } from '@statebloom/view';\nexport const store = createLocalStore();`;
    expect(injectDefineViewHmr(src, '/app/src/store.ts')).toBeNull();
  });

  it('skips non-JS/TS modules', () => {
    expect(injectDefineViewHmr('.x { color: red }', '/app/src/styles.css')).toBeNull();
    expect(injectDefineViewHmr(DEFINEVIEW_MODULE, '/app/src/data.json')).toBeNull();
  });

  it('skips modules under node_modules even if they call defineView', () => {
    expect(
      injectDefineViewHmr(DEFINEVIEW_MODULE, '/app/node_modules/@statebloom/view/dist/x.js')
    ).toBe(null);
  });

  it('is idempotent — never double-wraps an already-injected module', () => {
    const once = injectDefineViewHmr(DEFINEVIEW_MODULE, '/app/src/my-widget.ts');
    expect(once).not.toBeNull();
    expect(injectDefineViewHmr(once!, '/app/src/my-widget.ts')).toBeNull();
  });

  it('handles a module id carrying a query string', () => {
    const out = injectDefineViewHmr(DEFINEVIEW_MODULE, '/app/src/my-widget.ts?v=123');
    expect(out).not.toBeNull();
  });

  // The coverage above exercises one module per test. A single plugin instance transforms every
  // module in a project across the same dev-server session — this proves two distinct component
  // modules are each transformed correctly and independently, with no cross-call state leakage (the
  // transform is a pure, stateless function of its own arguments).
  it('independently transforms multiple distinct component modules in the same run', () => {
    const widgetA = `import { defineView, html } from '@statebloom/view';
defineView({ tag: 'widget-a', state: () => ({}), template: () => html\`a\` });`;
    const widgetB = `import { defineView, html } from '@statebloom/view';
defineView({ tag: 'widget-b', state: () => ({}), template: () => html\`b\` });`;

    const outA = injectDefineViewHmr(widgetA, '/app/src/widget-a.ts');
    const outB = injectDefineViewHmr(widgetB, '/app/src/widget-b.ts');

    expect(outA).not.toBeNull();
    expect(outB).not.toBeNull();
    expect(outA).toContain('widget-a');
    expect(outB).toContain('widget-b');
    // No cross-contamination — module A's output never references module B's tag and vice versa.
    expect(outA).not.toContain('widget-b');
    expect(outB).not.toContain('widget-a');
    // Both independently get correctly-ordered wiring (install before defineView, accept after).
    expect(outA!.indexOf('__statebloomInstallHmr();')).toBeLessThan(outA!.indexOf('defineView('));
    expect(outB!.indexOf('__statebloomInstallHmr();')).toBeLessThan(outB!.indexOf('defineView('));
    // A third call reusing widgetA's exact source (a second module that happens to have identical
    // source, e.g. copy-pasted) still transforms independently of the two calls above.
    const outAAgain = injectDefineViewHmr(widgetA, '/app/src/widget-a-copy.ts');
    expect(outAAgain).toEqual(outA);
  });
});

describe('statebloomDefineViewHmr', () => {
  it('returns a dev-only plugin with no production apply and a stable name', () => {
    const plugin = statebloomDefineViewHmr();
    // `apply: 'serve'` is the whole production-safety argument — a `vite build` never invokes
    // this plugin's transform, so no HMR/mutable-registration code reaches a production bundle. See
    // scripts/create-statebloom-smoke.mjs for the complementary end-to-end proof (grepping real built
    // output for the injected marker string).
    expect(plugin.apply).toBe('serve');
    expect(plugin.name).toBe('statebloom-defineview-hmr');
    expect(plugin.enforce).toBe('post');
    expect(typeof plugin.transform).toBe('function');
    expect(typeof plugin.configResolved).toBe('function');
  });
});

describe('injectDefineViewHmr — type arguments and scope', () => {
  it('wraps a module whose defineView call carries explicit type arguments', () => {
    const code = `export const v = defineView<{ n: number }>({ tag: 'x-y', state: () => ({}), template: () => null });`;
    const out = injectDefineViewHmr(code, '/proj/src/v.ts');
    expect(out).not.toBeNull();
    expect(out).toContain('import.meta.hot.accept()'); // a top-level call is its own boundary
  });

  it.each([
    ['a comment', '/* As in:\nconst X = defineView({});\n*/'],
    ['a template literal', 'const sample = `\ndefineView({});\n`;'],
  ])('does not take the text of %s for a top-level call', (_name, text) => {
    const code = `${text}\nexport function defineX() { return defineView({ tag: 'x-y' }); }`;
    const out = injectDefineViewHmr(code, '/proj/src/v.ts');
    expect(out).toContain('__statebloomInstallHmr();');
    expect(out).not.toContain('import.meta.hot.accept()');
  });

  it.each([
    ['after another binding', `const TAG = 'x-y', X = defineView({ tag: TAG });`],
    ['with a function type', `const X: Make<() => void> = defineView({ tag: 'x-y' });`],
  ])('accepts a module with a top-level call %s', (_name, code) => {
    expect(injectDefineViewHmr(code, '/proj/src/v.ts')).toContain('import.meta.hot.accept()');
  });

  it.each(['interface Props { n: number }', 'type Props = { n: number };'])(
    'accepts a TypeScript module that also exports %s',
    (type) => {
      const code = `export ${type}\nexport const C = defineView({ tag: 'x-c' });`;
      expect(injectDefineViewHmr(code, '/proj/src/c.ts')).toContain('import.meta.hot.accept()');
    }
  );

  it('does not wrap a workspace dependency outside src/', () => {
    const code = `export const v = defineView({ tag: 'x-y', state: () => ({}), template: () => null });`;
    expect(injectDefineViewHmr(code, '/proj/packages/ui/dist/v.js')).toBeNull();
  });

  // A checkout under a directory named `src`, such as `~/src/proj`.
  it.each([
    ['/work/src/proj', '/work/src/proj/src/c.ts', true],
    ['/work/src/proj', '/work/src/proj/src/c.ts?v=1', true],
    ['/work/src/proj', '/work/src/proj/packages/ui/dist/c.js', false],
    ['/work/src/proj', '/work/src/proj/vite.config.ts', false],
    ['/work/src/proj/app', '/work/src/proj/packages/ui/dist/c.js', false],
    ['/work/src/proj/app', '/work/src/proj/packages/ui/src/c.ts', true],
    [String.raw`C:\src\proj`, String.raw`C:\src\proj\dist\c.js`, false],
    [String.raw`C:\src\proj`, 'C:/src/proj/src/c.ts', true],
  ])('in the project %s, wraps %s: %s', (projectDir, id, isWrapped) => {
    const code = `export const v = defineView({ tag: 'x-y', state: () => ({}), template: () => null });`;
    expect(injectDefineViewHmr(code, id, projectDir) !== null).toBe(isWrapped);
  });
});
