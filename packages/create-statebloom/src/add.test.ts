// `--add` against small projects on disk: what it writes for each framework, that a second run
// plans nothing, and that a project it does not know is left alone.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { run } from './create-statebloom.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'statebloom-add-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let projects = 0;
function project(files: Record<string, string>): string {
  const root = join(scratch, String(++projects));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const manifest = (dependencies: Record<string, string>): string =>
  `${JSON.stringify({ name: 'app', dependencies }, null, 2)}\n`;
const read = (root: string, path: string): string => readFileSync(join(root, path), 'utf8');

async function add(root: string, ...flags: string[]): Promise<{ code: number; output: string }> {
  const lines: unknown[] = [];
  const keep = (line: unknown): void => void lines.push(line);
  const log = vi.spyOn(console, 'log').mockImplementation(keep);
  const error = vi.spyOn(console, 'error').mockImplementation(keep);
  try {
    const code = await run(['--add', '--no-install', ...flags, root], { interactive: false });
    return { code, output: lines.join('\n') };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

const react = {
  'package.json': manifest({ react: '^19.0.0', vite: '^8.0.0' }),
  'tsconfig.json': '{}\n',
  'src/main.tsx': "import App from './App';\n",
};

describe('create-statebloom --add', () => {
  it('sets up a React project with the stylesheet, and changes nothing the second time', async () => {
    const root = project(react);
    expect((await add(root, '--yes')).code).toBe(0);
    expect(read(root, 'src/main.tsx')).toBe("import './statebloom';\nimport App from './App';\n");
    const module = read(root, 'src/statebloom.ts');
    expect(module).toContain("import '@statebloom/ui/styles.css';");
    expect(module).toContain("import type {} from '@statebloom/ui/jsx/react';");
    expect(module).toContain('defineInput();');
    expect(Object.keys(JSON.parse(read(root, 'package.json')).dependencies)).toEqual([
      '@statebloom/ui',
      '@statebloom/view',
      'react',
      'vite',
    ]);
    expect(existsSync(join(root, '.agents/skills/statebloom/SKILL.md'))).toBe(true);
    expect((await add(root, '--yes')).output).toContain('Nothing to change');
  });

  it('edits the Tailwind entry and links no stylesheet', async () => {
    const root = project({
      ...react,
      'package.json': manifest({ react: '19', tailwindcss: '^4.1.0', vite: '8' }),
      'src/index.css': "@import 'tailwindcss';\nbody {}\n",
    });
    await add(root, '--yes');
    expect(read(root, 'src/index.css')).toBe(
      "@import 'tailwindcss';\n@import '@statebloom/ui/variants.css';\n@import '@statebloom/ui/tokens.css';\n@source '../node_modules/@statebloom/ui/dist';\n@source '../node_modules/@statebloom/view/dist';\nbody {}\n"
    );
    expect(read(root, 'src/statebloom.ts')).not.toContain('styles.css');
  });

  it('tells the Vue compiler about the tags and types the chosen ones', async () => {
    const root = project({
      'package.json': manifest({ vue: '^3.5.0', vite: '8' }),
      'tsconfig.json': '{}\n',
      'src/main.ts': '',
      'vite.config.ts': 'export default { plugins: [vue()] };\n',
    });
    await add(root, '--yes', '--elements', 'switch');
    expect(read(root, 'vite.config.ts')).toContain(
      "isCustomElement: (tag) => tag.startsWith('sb-')"
    );
    expect(read(root, 'src/statebloom.ts')).toContain("'sb-switch': new ()");
  });

  it('loads the elements from each Astro document', async () => {
    const root = project({
      'package.json': manifest({ astro: '^5.0.0' }),
      'src/layouts/Base.astro': '<html><body><slot /></body></html>\n',
    });
    await add(root, '--yes');
    expect(read(root, 'src/layouts/Base.astro')).toContain("import '../statebloom';");
    expect((await add(root, '--yes')).output).toContain('Nothing to change');
  });

  it.each([
    ['a Next project', { next: '16', react: '19' }],
    ['an unknown project', { express: '5' }],
  ])('refuses %s with the manual steps and writes nothing', async (_name, dependencies) => {
    const before = manifest(dependencies);
    const root = project({ 'package.json': before });
    const { code, output } = await add(root, '--yes');
    expect(code).toBe(1);
    expect(output).toContain('To add StateBloom by hand');
    expect(read(root, 'package.json')).toBe(before);
    expect(existsSync(join(root, 'AGENTS.md'))).toBe(false);
  });

  it('writes nothing without --yes when there is no terminal', async () => {
    const root = project(react);
    expect((await add(root)).code).toBe(1);
    expect(existsSync(join(root, 'src/statebloom.ts'))).toBe(false);
  });
});
