// The command line of create-statebloom: flags are recognised instead of becoming directory names,
// a missing directory without a terminal is an error instead of a silent hang, and a next-steps `cd`
// to a path with whitespace is quoted. `run` is called in-process; the version comes from package.json.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { nextSteps, run } from './create-statebloom.mjs';
import { mergePackageJson } from './sanitize.js';

// The real module, with a merge step a test can make fail.
vi.mock(import('./sanitize.js'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, mergePackageJson: vi.fn(actual.mergePackageJson) };
});

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
) as { version: string };

let scratch: string;
let out: string[];
let err: string[];

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'sb-cli-')));
  out = [];
  err = [];
  vi.spyOn(console, 'log').mockImplementation(
    (...args: unknown[]) => void out.push(args.join(' '))
  );
  vi.spyOn(console, 'error').mockImplementation(
    (...args: unknown[]) => void err.push(args.join(' '))
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

const filesIn = (directory: string): string[] =>
  readdirSync(directory, { encoding: 'utf8', recursive: true }).map((file) =>
    file.split(sep).join('/')
  );

/** Directories a mistaken run would have scaffolded into the working directory. */
function strayDirectories(names: readonly string[]): string[] {
  const found = names.filter((name) => existsSync(resolve(process.cwd(), name)));
  for (const name of found) rmSync(resolve(process.cwd(), name), { recursive: true, force: true });
  return found;
}

describe('create-statebloom command line', () => {
  it.each(['--help', '-h'])('%s prints the usage and exits 0 without scaffolding', async (flag) => {
    expect(await run([flag], { interactive: false })).toBe(0);
    expect(out.join('\n')).toContain('Usage: create-statebloom');
    expect(err).toEqual([]);
    expect(strayDirectories([flag])).toEqual([]);
  });

  it.each(['--version', '-v'])('%s prints the package version and exits 0', async (flag) => {
    expect(await run([flag], { interactive: false })).toBe(0);
    expect(out).toEqual([version]);
    expect(strayDirectories([flag])).toEqual([]);
  });

  it('rejects an unknown option with the usage and exit 1, scaffolding nothing', async () => {
    expect(await run(['--sb-cli-test-unknown'], { interactive: true })).toBe(1);
    expect(err.join('\n')).toContain('unknown option "--sb-cli-test-unknown"');
    expect(err.join('\n')).toContain('Usage: create-statebloom');
    expect(out).toEqual([]);
    expect(strayDirectories(['--sb-cli-test-unknown'])).toEqual([]);
  });

  it('rejects a second directory rather than ignoring it', async () => {
    expect(await run([join(scratch, 'a'), join(scratch, 'b')], { interactive: true })).toBe(1);
    expect(err.join('\n')).toContain('expected one directory');
    expect(existsSync(join(scratch, 'a'))).toBe(false);
  });

  it('scaffolds the application, without what only --minimal has', async () => {
    const target = join(scratch, 'app');
    expect(await run([target], { interactive: false })).toBe(0);
    const files = filesIn(target);
    expect(files).toContain('src/tasks-page.ts');
    expect(files).toContain('public/load-failure.js');
    expect(files).toContain('src/vite-env.d.ts');
    expect(files.filter((file) => /hello-counter|no-build|vendor/.test(file))).toEqual([]);
    const manifest = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
    expect(manifest.name).toBe('app');
    expect(Object.keys(manifest.dependencies)).toEqual([
      '@statebloom/core',
      '@statebloom/local-first',
      '@statebloom/router',
      '@statebloom/ui',
      '@statebloom/view',
    ]);
    expect(manifest.scripts.verify).toBe('statebloom-verify');
  });

  it('asks for one version of a package in both projects', () => {
    const [base, app] = ['template', 'template-app'].map((name) => {
      const manifest = JSON.parse(
        readFileSync(new URL(`../${name}/package.json`, import.meta.url), 'utf8')
      ) as Record<'dependencies' | 'devDependencies', Record<string, string>>;
      return { ...manifest.dependencies, ...manifest.devDependencies };
    });
    const { '@statebloom/router': _router, '@statebloom/ui': _ui, ...shared } = app!;
    expect(base).toMatchObject(shared);
  });

  it.each([
    ['before', (target: string) => ['--minimal', target]],
    ['after', (target: string) => [target, '--minimal']],
  ])('scaffolds the minimal project with --minimal %s the directory', async (_where, args) => {
    const target = join(scratch, 'small');
    expect(await run(args(target), { interactive: false })).toBe(0);
    const files = filesIn(target);
    expect(files).toContain('src/hello-counter.ts');
    expect(files).toContain('no-build.html');
    expect(files.filter((file) => /tasks-page|theme/.test(file))).toEqual([]);
    const { dependencies } = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
    expect(dependencies).not.toHaveProperty('@statebloom/ui');
  });

  it('scaffolds a directory named like an option after `--`', async () => {
    const target = join(scratch, '-odd');
    expect(await run(['--', target], { interactive: false })).toBe(0);
    expect(existsSync(join(target, 'package.json'))).toBe(true);
  });

  it('exits 1 with the usage, instead of waiting on a prompt, when there is no terminal and no directory', async () => {
    expect(await run([], { interactive: false })).toBe(1);
    expect(err.join('\n')).toContain('stdin is not a terminal');
    expect(err.join('\n')).toContain('Usage: create-statebloom');
    // A blank argument is no directory either.
    err.length = 0;
    expect(await run(['  '], { interactive: false })).toBe(1);
    expect(err.join('\n')).toContain('stdin is not a terminal');
  });

  it('quotes the cd target in the next steps when it contains whitespace', () => {
    expect(nextSteps('my app', 'npm/11.4.0 node/v24.4.0')).toContain('  cd "my app"');
    expect(nextSteps('../My Projects/app', undefined)).toContain('  cd "../My Projects/app"');
    expect(nextSteps('my-app', undefined)).toContain('  cd my-app');
  });

  it('prints the quoted cd line after scaffolding into a path with a space', async () => {
    const target = join(scratch, 'my app');
    expect(await run([target], { interactive: false })).toBe(0);
    expect(out.filter((line) => line.trimStart().startsWith('cd '))).toHaveLength(1);
    expect(out.find((line) => line.trimStart().startsWith('cd '))).toMatch(/^ {2}cd ".* app"$/);
  });
});

describe('create-statebloom when a scaffold fails partway', () => {
  const fail = (): string => {
    throw new Error('disk full');
  };

  it('removes the directory it created, so that the same command works again', async () => {
    const target = join(scratch, 'app');
    vi.mocked(mergePackageJson).mockImplementationOnce(fail);
    await expect(run([target], { interactive: false })).rejects.toThrow('disk full');
    expect(existsSync(target)).toBe(false);
    expect(await run([target], { interactive: false })).toBe(0);
  });

  it('empties the empty directory it was given, and keeps it', async () => {
    vi.mocked(mergePackageJson).mockImplementationOnce(fail);
    await expect(run([scratch], { interactive: false })).rejects.toThrow('disk full');
    expect(readdirSync(scratch)).toEqual([]);
  });

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)(
    'removes what it wrote on %s, then lets the signal end the process',
    async (signal) => {
      const target = join(scratch, 'app');
      const before = process.listenerCount(signal);
      const kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
      let leftBehind: boolean | undefined;
      vi.mocked(mergePackageJson).mockImplementationOnce(() => {
        process.listeners(signal).at(-1)?.(signal);
        leftBehind = existsSync(target);
        return fail();
      });
      await expect(run([target], { interactive: false })).rejects.toThrow('disk full');
      expect(leftBehind).toBe(false);
      expect(kill).toHaveBeenCalledWith(process.pid, signal);
      expect(process.listenerCount(signal)).toBe(before);
    }
  );
});
