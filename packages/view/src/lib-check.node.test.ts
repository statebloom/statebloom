// @vitest-environment node
// Node only: runs the TypeScript compiler.
//
// A consumer project with TypeScript's default `skipLibCheck: false` type-checks imports of every
// entry point, the root entry included. With it off, the compiler checks every `.d.ts` file an
// import reaches, so one dependency `.d.ts` that does not compile under the consumer's `lib` fails
// the consumer's build.
// Motion's did (`HTMLWebViewElement`, absent from the `DOM` lib) while `@statebloom/view` re-exported
// Motion's types; `animation-controller.ts` now declares its own.
//
// It checks the built declarations (`dist/*.d.ts`), the files a consumer's compiler reads, through
// the package's `exports` map: the fixture links this package into its own `node_modules`. `pnpm
// test` builds every package before it runs the tests.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tscBin = join(
  dirname(createRequire(import.meta.url).resolve('typescript/package.json')),
  'bin',
  'tsc'
);

const CONSUMER = `import { defineView, html, signal } from '@statebloom/view';
import {
  AnimationController,
  springTransition,
  type AnimationOptions,
  type DOMKeyframesDefinition,
} from '@statebloom/view/animation';
import * as anchor from '@statebloom/view/anchor';
import * as announcer from '@statebloom/view/announcer';
import * as async from '@statebloom/view/async';
import * as contentSecurityPolicy from '@statebloom/view/content-security-policy';
import * as context from '@statebloom/view/context';
import * as controllers from '@statebloom/view/controllers';
import * as dev from '@statebloom/view/dev';
import * as element from '@statebloom/view/element';
import * as forms from '@statebloom/view/forms';
import * as growingRows from '@statebloom/view/growing-rows';
import * as latencyBudget from '@statebloom/view/latency-budget';
import * as messages from '@statebloom/view/messages';
import * as overlays from '@statebloom/view/overlays';
import * as preUpgrade from '@statebloom/view/pre-upgrade';
import * as primitives from '@statebloom/view/primitives';
import * as shadow from '@statebloom/view/shadow';
import * as signals from '@statebloom/view/signals';
import * as table from '@statebloom/view/table';
import * as virtualList from '@statebloom/view/virtual-list';

export const entries = [
  anchor,
  announcer,
  async,
  contentSecurityPolicy,
  context,
  controllers,
  dev,
  element,
  forms,
  growingRows,
  latencyBudget,
  messages,
  overlays,
  preUpgrade,
  primitives,
  shadow,
  signals,
  table,
  virtualList,
];
const keyframes: DOMKeyframesDefinition = { opacity: [0, 1], x: ['-8px', null] };
const transition: AnimationOptions = { duration: 0.2, ease: [0.4, 0, 0.2, 1] };
const controller = new AnimationController(null);
export const handle = controller.animate(document.body, keyframes, transition);
export const spring = springTransition({ bounce: 0.1 });
export const count = signal(0);
export const Counter = defineView({
  tag: 'lib-check-counter',
  state: () => ({ count }),
  template: (state) => html\`<p>\${state.count()}</p>\`,
});
`;

const TSCONFIG = {
  compilerOptions: {
    strict: true,
    noEmit: true,
    skipLibCheck: false,
    target: 'ES2022',
    module: 'NodeNext',
    moduleResolution: 'NodeNext',
    lib: ['ES2023', 'DOM', 'DOM.Iterable'],
    types: [],
  },
  files: ['consumer.ts'],
};

const fixtures: string[] = [];

afterAll(() => {
  for (const dir of fixtures) rmSync(dir, { recursive: true, force: true });
});

function typeCheck(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'statebloom-lib-check-'));
  fixtures.push(dir);
  mkdirSync(join(dir, 'node_modules', '@statebloom'), { recursive: true });
  // 'junction' makes the directory link without elevated rights on Windows; POSIX ignores it.
  symlinkSync(packageDir, join(dir, 'node_modules', '@statebloom', 'view'), 'junction');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(TSCONFIG));
  writeFileSync(join(dir, 'consumer.ts'), source);
  try {
    return execFileSync(process.execPath, [tscBin, '-p', dir], { encoding: 'utf8' });
  } catch (error) {
    const { stdout, stderr } = error as { stderr?: string; stdout?: string };
    return `tsc failed:\n${stdout ?? ''}${stderr ?? ''}`;
  }
}

describe('entry points under skipLibCheck: false', () => {
  it('a consumer importing every @statebloom/view entry type-checks', () => {
    if (!existsSync(join(packageDir, 'dist', 'index.d.ts'))) {
      throw new Error(
        'packages/view/dist is missing: build the package first (`pnpm -r run build`)'
      );
    }
    expect(typeCheck(CONSUMER)).toBe('');
  }, 60_000);
});
