// Real Vite module-graph + HMR pipeline (no browser): editing a scaffolded component must
// produce a hot `update` payload, not a `full-reload`. Runs against a copy of create-statebloom's own
// `template/src` with stub `@statebloom/*` packages (the test needs the module graph, not working views).
// The edit is delivered by emitting `change` on the server's watcher, so the server runs with `watch: null`
// (an inert watcher that still carries Vite's own listeners). A real watcher on macOS also reports fixture
// files written a few milliseconds before it started as `change` events nobody made, about 100 ms later and
// after `ready`. No condition the server exposes marks them done, and one for `todo-store.ts` (which
// `app.ts` does not accept) is a legitimate `full-reload`.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import { statebloomDefineViewHmr } from './vite-statebloom-hmr.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const templateSrc = path.resolve(here, '../../create-statebloom/template/src');
const runtimeVersion = (
  JSON.parse(readFileSync(path.resolve(here, '../../view/package.json'), 'utf8')) as {
    version: string;
  }
).version;

let scratch: string | null = null;
afterEach(() => {
  if (scratch !== null) rmSync(scratch, { force: true, recursive: true });
  scratch = null;
});

/** An app in a new scratch directory, or in `parents` below it. */
function makeApp(parents = ''): string {
  scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'sb-hmr-')));
  const app = path.join(scratch, parents);
  mkdirSync(path.join(app, 'src'), { recursive: true });
  for (const f of ['app', 'hello-counter', 'rename-title', 'todo-store']) {
    cpSync(path.join(templateSrc, `${f}.ts`), path.join(app, 'src', `${f}.ts`));
  }
  writeFileSync(path.join(app, 'package.json'), '{"name":"hmrapp","type":"module"}');
  const stubs: Record<string, string> = {
    view:
      'export const defineView=()=>class{};export const html=()=>"";export const signal=()=>({});' +
      'export const installUnregisteredElementCheck=()=>{};' +
      'export const computed=()=>({});export const announce=()=>{};' +
      'export const createRef=()=>({});export const ref=()=>{};',
    core: 'export const asEntityId=(x)=>x;',
    'local-first': 'export const createLocalStore=()=>({});',
  };
  for (const [name, source] of Object.entries(stubs)) {
    const dir = path.join(app, 'node_modules/@statebloom', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({
        name: `@statebloom/${name}`,
        version: name === 'view' ? runtimeVersion : '0.1.0',
        type: 'module',
        exports: { '.': './index.js', ...(name === 'view' && { './dev': './dev.js' }) },
      })
    );
    writeFileSync(path.join(dir, 'index.js'), source);
  }
  // What the plugin imports into a component module.
  writeFileSync(
    path.join(app, 'node_modules/@statebloom/view/dev.js'),
    'export const installDefineViewHotReload=()=>{};export const acceptDefineViewHotReload=()=>{};'
  );
  return app;
}

/** Stands for the edit that removes the file. */
const DELETED = Symbol('deleted');

/** The HMR payload types sent when `edited` changes, after `/src/<module>` for each of `loaded` was
 * served. `extra` adds source files to the scaffold's; `nextSource` is what the edit writes, or
 * `DELETED`. */
async function editAndCollect(
  edited: string,
  loaded: readonly string[] = ['app.ts', edited],
  extra: Readonly<Record<string, string>> = {},
  nextSource?: string | typeof DELETED
): Promise<string[]> {
  const app = makeApp();
  for (const [name, source] of Object.entries(extra)) {
    writeFileSync(path.join(app, 'src', name), source);
  }
  const server = await createServer({
    root: app,
    configFile: false,
    logLevel: 'silent',
    server: {
      middlewareMode: true,
      watch: null,
      hmr: { port: 24_811 + Math.floor(Math.random() * 500) },
    },
    optimizeDeps: { noDiscovery: true },
    plugins: [statebloomDefineViewHmr()],
  });
  const sent: string[] = [];
  const hot = server.environments.client.hot;
  const origSend = hot.send.bind(hot) as (...a: unknown[]) => void;
  hot.send = ((...args: unknown[]) => {
    sent.push((args[0] as { type?: string }).type ?? '');
    origSend(...args);
  }) as typeof hot.send;
  try {
    for (const module of loaded) await server.transformRequest(`/src/${module}`);
    const file = path.join(app, 'src', edited);
    if (nextSource === DELETED) rmSync(file);
    else if (nextSource !== undefined) writeFileSync(file, nextSource);
    server.watcher.emit(nextSource === DELETED ? 'unlink' : 'change', file);
    await new Promise((r) => setTimeout(r, 400));
  } finally {
    await server.close();
  }
  return sent;
}

describe('statebloomDefineViewHmr() against the scaffold, real Vite HMR', () => {
  it('editing the scaffold hello-counter.ts sends a hot update, not a full-reload', async () => {
    const sent = await editAndCollect('hello-counter.ts');
    expect(sent).toContain('update');
    expect(sent).not.toContain('full-reload');
  });

  it('deleting a loaded component module sends no error payload', async () => {
    const sent = await editAndCollect(
      'hello-counter.ts',
      ['app.ts', 'hello-counter.ts'],
      {},
      DELETED
    );
    expect(sent).not.toContain('error');
    expect(sent.some((type) => type === 'full-reload' || type === 'update')).toBe(true);
  });

  // A re-evaluated module has new instances of its module-scope state, and an importer that is not
  // re-evaluated keeps the old ones, so the page reloads instead.
  describe('a component module that exports module-scope state', () => {
    const counter = `import { defineView, html, signal } from '@statebloom/view';
import { label } from './label';
export const count = signal(0);
export const Counter = defineView({ tag: 'x-counter', state: () => ({}), template: () => html\`\${label}\${count()}\` });
`;
    // Itself a hot boundary, so without the plugin's check an update to the counter would stop here.
    const panel = `import { defineView, html } from '@statebloom/view';
import { count } from './counter';
export const Panel = defineView({ tag: 'x-panel', state: () => ({}), template: () => html\`\${count()}\` });
`;
    const extra = {
      'counter.ts': counter,
      'label.ts': `export const label = 'n: ';\n`,
      'main.ts': `import { count } from './counter';\nimport './panel';\ncount();\n`,
      'panel.ts': panel,
      'panel-only.ts': `import './panel';\n`,
    };

    it('reloads the page on an edit', async () => {
      const loaded = ['main.ts', 'counter.ts', 'panel.ts', 'label.ts'];
      expect(await editAndCollect('counter.ts', loaded, extra)).toEqual(['full-reload']);
    });

    it('reloads although every importer accepts its own updates', async () => {
      const loaded = ['panel-only.ts', 'panel.ts', 'counter.ts', 'label.ts'];
      expect(await editAndCollect('counter.ts', loaded, extra)).toEqual(['full-reload']);
    });

    it('reloads when a module it imports is edited, which re-evaluates it too', async () => {
      const loaded = ['panel-only.ts', 'panel.ts', 'counter.ts', 'label.ts'];
      expect(await editAndCollect('label.ts', loaded, extra)).toEqual(['full-reload']);
    });

    it('reloads on the edit that turns an export into state', async () => {
      const loaded = ['main.ts', 'counter.ts', 'panel.ts', 'label.ts'];
      const plain = {
        ...extra,
        'counter.ts': counter.replace('signal(0)', '(): number => 0'),
      };
      const typed = `export interface Props { readonly n: number }\n${counter}`;
      expect(await editAndCollect('counter.ts', loaded, plain, typed)).toEqual(['full-reload']);
    });

    it('keeps updating when an edit adds a type or a constant export', async () => {
      const loaded = ['main.ts', 'counter.ts', 'panel.ts', 'label.ts'];
      const plain = counter.replace('signal(0)', '(): number => 0');
      const next = `export interface Props { readonly n: number }\nexport const TAG = 'x' as const;\n${plain}`;
      const sent = await editAndCollect(
        'counter.ts',
        loaded,
        { ...extra, 'counter.ts': plain },
        next
      );
      expect(sent).toEqual(['update']);
    });

    it('reloads the page when the module is deleted', async () => {
      const loaded = ['main.ts', 'counter.ts', 'panel.ts', 'label.ts'];
      expect(await editAndCollect('counter.ts', loaded, extra, DELETED)).toEqual(['full-reload']);
    });

    it('keeps updating a component that only imports the state', async () => {
      const loaded = ['main.ts', 'counter.ts', 'panel.ts', 'label.ts'];
      expect(await editAndCollect('panel.ts', loaded, extra)).toEqual(['update']);
    });
  });

  it('bundles what it imports before the first request, which would reload the page otherwise', async () => {
    const server = await createServer({
      root: makeApp(),
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false },
      plugins: [statebloomDefineViewHmr()],
    });
    try {
      await expect
        .poll(() => Object.keys(server.environments.client.depsOptimizer?.metadata.optimized ?? {}))
        .toContain('@statebloom/view/dev');
    } finally {
      await server.close();
    }
  });

  it('every scaffold component module is its own HMR boundary, so a new one needs no accept list', async () => {
    const app = makeApp();
    const server = await createServer({
      root: app,
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false },
      optimizeDeps: { noDiscovery: true },
      plugins: [statebloomDefineViewHmr()],
    });
    try {
      const accepting: Record<string, boolean | undefined> = {};
      for (const file of ['hello-counter', 'rename-title']) {
        await server.transformRequest(`/src/${file}.ts`);
        const mod = await server.environments.client.moduleGraph.getModuleByUrl(`/src/${file}.ts`);
        accepting[file] = mod?.isSelfAccepting;
      }
      expect(accepting).toEqual({ 'hello-counter': true, 'rename-title': true });
    } finally {
      await server.close();
    }
  });

  it.each([
    ['the project', ''],
    ['its src directory', 'src'],
  ])(
    'wraps only what is under src/ of a project below another src/, with %s as the Vite root',
    async (_what, root) => {
      const app = makeApp('src/proj');
      const component = `import { defineView, html } from '@statebloom/view';
export const X = defineView({ tag: 'x-c', state: () => ({}), template: () => html\`c\` });
`;
      const files = ['src/c.ts', 'packages/ui/dist/c.js', 'beside.ts'].map((f) =>
        path.join(app, f)
      );
      const server = await createServer({
        root: path.join(app, root),
        configFile: false,
        logLevel: 'silent',
        server: { middlewareMode: true, hmr: false, fs: { allow: [app] } },
        optimizeDeps: { noDiscovery: true },
        plugins: [statebloomDefineViewHmr()],
      });
      try {
        const wrapped: boolean[] = [];
        for (const file of files) {
          mkdirSync(path.dirname(file), { recursive: true });
          writeFileSync(file, component);
          const served = await server.transformRequest(`/@fs${file}`);
          wrapped.push(served!.code.includes('__statebloomInstallHmr'));
        }
        expect(wrapped).toEqual([true, false, false]);
      } finally {
        await server.close();
      }
    }
  );

  it('a top-level defineView module is itself an HMR boundary', async () => {
    const app = makeApp();
    const server = await createServer({
      root: app,
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false },
      optimizeDeps: { noDiscovery: true },
      plugins: [statebloomDefineViewHmr()],
    });
    try {
      writeFileSync(
        path.join(app, 'src/top.ts'),
        "import { defineView, html } from '@statebloom/view';\ndefineView({ tag: 'x-top', state: () => ({}), template: () => html`t` });\n"
      );
      await server.transformRequest('/src/top.ts');
      const mod = await server.environments.client.moduleGraph.getModuleByUrl('/src/top.ts');
      expect(mod?.isSelfAccepting).toBe(true);
    } finally {
      await server.close();
    }
  });
});
