// `create-statebloom --add`: puts StateBloom into an existing Vite (React or Vue) or Astro project.
// `planAdd` reads the project and says what would change, without writing; `applyAdd` writes that
// plan. Every change is skipped when the project already has it, so a second run plans nothing.
//
// Zero dependencies: node:fs and node:path.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export type Framework = 'astro' | 'react' | 'vue';
export type PackageManager = 'bun' | 'npm' | 'pnpm' | 'yarn';

/** The elements `--elements` can name: `sb-<name>`, registered by `define<Name>()` of `@statebloom/ui`. */
export const ELEMENTS: readonly string[] = [
  'app-shell',
  'avatar',
  'badge',
  'breadcrumb',
  'button',
  'callout',
  'card',
  'checkbox',
  'checkbox-group',
  'data-list',
  'date-picker',
  'empty-state',
  'error-state',
  'file-input',
  'input',
  'item',
  'number-input',
  'otp-input',
  'pagination',
  'progress',
  'side-nav',
  'skeleton',
  'slider',
  'sparkline',
  'spinner',
  'switch',
  'sync-status',
  'tabs',
  'textarea',
];

export const DEFAULT_ELEMENTS: readonly string[] = ['button', 'input'];

export interface FileChange {
  readonly content: string;
  readonly existed: boolean;
  /** Path relative to the project, with `/` separators. */
  readonly path: string;
}

export interface AddPlan {
  readonly changes: readonly FileChange[];
  readonly framework: Framework;
  /** Whether `package.json` gains a dependency, so the packages have to be installed. */
  readonly install: boolean;
  readonly packageManager: PackageManager;
  readonly tailwind: boolean;
}

/** A project `--add` will not change, with why. */
export class Unsupported extends Error {
  override name = 'Unsupported';
}

export const MANUAL_STEPS = `To add StateBloom by hand:
  1. Install @statebloom/view and @statebloom/ui.
  2. Without Tailwind, import '@statebloom/ui/styles.css'. With Tailwind v4, add to the CSS entry
     @import '@statebloom/ui/variants.css', @import '@statebloom/ui/tokens.css' and an @source line
     for the dist of @statebloom/ui and of @statebloom/view.
  3. Call defineInput(), defineButton() and so on once, in code that runs in the browser.
  4. In Vue, tell the compiler that sb- tags are custom elements.
  5. Read node_modules/@statebloom/view/skills/statebloom/SKILL.md, "Using elements inside another
     framework".`;

const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = 'statebloom/SKILL.md';
const AGENTS_HEADING = '## StateBloom';
const AGENTS_SECTION = `${AGENTS_HEADING}

This project uses StateBloom elements (\`sb-*\` tags). Read \`.agents/skills/statebloom/SKILL.md\`
before writing code with them. Before guessing an export or a diagnostic, run
\`npx --no statebloom-help <export|code>\`.
`;

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** Every file under `dir` (relative to `root`) whose name ends in `extension`, sorted. */
function filesUnder(root: string, dir: string, extension: string): string[] {
  const absolute = join(root, dir);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith(extension) && !name.split(sep).includes('node_modules'))
    .map((name) => join(dir, name).split(sep).join('/'))
    .toSorted();
}

function detectFramework(dependencies: Record<string, string>): Framework {
  if ('astro' in dependencies) return 'astro';
  for (const meta of ['next', 'nuxt', '@remix-run/react', 'gatsby']) {
    if (meta in dependencies) {
      throw new Unsupported(
        `this is a ${meta} project; --add sets up Vite (React, Vue) and Astro.`
      );
    }
  }
  const framework = 'vue' in dependencies ? 'vue' : 'react' in dependencies ? 'react' : undefined;
  if (framework === undefined) {
    throw new Unsupported('package.json names none of react, vue and astro.');
  }
  if (!('vite' in dependencies)) {
    throw new Unsupported(`this ${framework} project is not built with Vite.`);
  }
  return framework;
}

function detectPackageManager(root: string, userAgent: string | undefined): PackageManager {
  const lockfiles: ReadonlyArray<readonly [string, PackageManager]> = [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lock', 'bun'],
    ['bun.lockb', 'bun'],
    ['package-lock.json', 'npm'],
  ];
  const found = lockfiles.find(([file]) => existsSync(join(root, file)));
  if (found) return found[1];
  const name = userAgent?.split('/', 1)[0];
  return name === 'pnpm' || name === 'yarn' || name === 'bun' ? name : 'npm';
}

/** The version ranges a new project gets, so `--add` and the scaffold install the same releases. */
function packagedRanges(): Record<string, string> {
  const manifest = JSON.parse(
    readFileSync(join(PACKAGE_DIR, 'template-app/package.json'), 'utf8')
  ) as Manifest;
  const ranges = manifest.dependencies ?? {};
  return {
    '@statebloom/ui': ranges['@statebloom/ui']!,
    '@statebloom/view': ranges['@statebloom/view']!,
  };
}

const pascal = (name: string): string =>
  name.replaceAll(/(?:^|-)([a-z])/g, (_, letter: string) => letter.toUpperCase());

interface ModuleOptions {
  readonly elements: readonly string[];
  readonly framework: Framework;
  readonly stylesheet: boolean;
  readonly typescript: boolean;
}

/** The one module that registers the chosen elements and types their tags. */
function registrationModule(options: ModuleOptions): string {
  const { elements, framework, stylesheet, typescript } = options;
  const defines = elements.map((name) => `define${pascal(name)}`);
  const lines = [
    '// Registers the StateBloom elements this project uses. Add one `define*()` call per element.',
    `import { ${defines.join(', ')} } from '@statebloom/ui';`,
  ];
  if (stylesheet) lines.push("import '@statebloom/ui/styles.css';");
  if (typescript && framework === 'react') {
    lines.push("import type {} from '@statebloom/ui/jsx/react';");
  }
  lines.push('', ...defines.map((define) => `${define}();`));
  if (typescript && framework === 'vue') {
    lines.push(
      '',
      '// Types the tags in templates.',
      "declare module 'vue' {",
      '  interface GlobalComponents {',
      ...elements.map(
        (name) =>
          `    'sb-${name}': new () => { $props: Partial<HTMLElementTagNameMap['sb-${name}']> };`
      ),
      '  }',
      '}'
    );
  }
  return `${lines.join('\n')}\n`;
}

/** The tags' types in `.astro` markup. */
function astroTypes(elements: readonly string[]): string {
  return `// Types the StateBloom tags in .astro files.
declare namespace astroHTML.JSX {
  interface IntrinsicElements {
${elements
  .map(
    (name) =>
      `    'sb-${name}': HTMLAttributes &\n      Omit<Partial<HTMLElementTagNameMap['sb-${name}']>, keyof HTMLAttributes>;`
  )
  .join('\n')}
  }
}
`;
}

const importPath = (from: string, to: string): string => {
  const path = relative(dirname(from), to).split(sep).join('/');
  return path.startsWith('.') ? path : `./${path}`;
};

const TAILWIND_IMPORT = /^@import\s+(['"])tailwindcss\1[^;\n]*;[^\n]*$/m;

/** The Tailwind entry with StateBloom's imports after `@import 'tailwindcss'`. */
function tailwindEntry(file: string, css: string): string {
  const modules = importPath(file, 'node_modules');
  const lines = [
    "@import '@statebloom/ui/variants.css';",
    "@import '@statebloom/ui/tokens.css';",
    `@source '${modules}/@statebloom/ui/dist';`,
    `@source '${modules}/@statebloom/view/dist';`,
  ].filter((line) => !css.includes(line));
  if (lines.length === 0) return css;
  return css.replace(TAILWIND_IMPORT, (match) => [match, ...lines].join('\n'));
}

export interface PlanOptions {
  readonly elements?: readonly string[];
  readonly userAgent?: string | undefined;
}

export function planAdd(root: string, options: PlanOptions = {}): AddPlan {
  const elements = options.elements ?? DEFAULT_ELEMENTS;
  const unknown = elements.filter((name) => !ELEMENTS.includes(name));
  if (unknown.length > 0) {
    throw new Unsupported(
      `unknown element ${unknown.join(', ')}. --elements takes: ${ELEMENTS.join(', ')}.`
    );
  }
  const read = (path: string): string | undefined =>
    existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined;

  const manifestText = read('package.json');
  if (manifestText === undefined) throw new Unsupported(`there is no package.json in ${root}.`);
  const manifest = JSON.parse(manifestText) as Manifest;
  const dependencies = { ...manifest.devDependencies, ...manifest.dependencies };
  const framework = detectFramework(dependencies);
  const typescript = existsSync(join(root, 'tsconfig.json'));
  const extension = typescript ? 'ts' : 'js';

  const changes: FileChange[] = [];
  /** Plans `content` for `path` unless the file has it already. */
  const change = (path: string, content: string): void => {
    const current = read(path);
    if (current !== content) changes.push({ path, content, existed: current !== undefined });
  };
  /** Plans a file only where there is none: a second run keeps what the project made of it. */
  const create = (path: string, content: string): void => {
    if (!existsSync(join(root, path))) changes.push({ path, content, existed: false });
  };

  const missing = Object.entries(packagedRanges()).filter(([name]) => !(name in dependencies));
  if (missing.length > 0) {
    const merged = Object.fromEntries(
      [...Object.entries(manifest.dependencies ?? {}), ...missing].toSorted(([a], [b]) =>
        a < b ? -1 : 1
      )
    );
    change('package.json', `${JSON.stringify({ ...manifest, dependencies: merged }, null, 2)}\n`);
  }

  const tailwindVersion = dependencies['tailwindcss'];
  const tailwind = tailwindVersion !== undefined && /^[\^~>=v ]*4/.test(tailwindVersion);
  if (tailwind) {
    const entry = filesUnder(root, 'src', '.css').find((file) => TAILWIND_IMPORT.test(read(file)!));
    if (entry === undefined) {
      throw new Unsupported(
        "Tailwind v4 is installed, but no CSS file under src/ has @import 'tailwindcss'."
      );
    }
    change(entry, tailwindEntry(entry, read(entry)!));
  }

  const module = `src/statebloom.${extension}`;
  create(module, registrationModule({ elements, framework, stylesheet: !tailwind, typescript }));

  if (framework === 'astro') {
    const documents = filesUnder(root, 'src', '.astro').filter((file) =>
      read(file)!.includes('</body>')
    );
    if (documents.length === 0) {
      throw new Unsupported('no .astro file under src/ has a </body> to load the elements from.');
    }
    for (const file of documents) {
      const text = read(file)!;
      const path = importPath(file, 'src/statebloom');
      if (text.includes(`import '${path}';`)) continue;
      change(file, text.replace('</body>', `<script>\n  import '${path}';\n</script>\n</body>`));
    }
    if (typescript) create('src/statebloom-elements.d.ts', astroTypes(elements));
  } else {
    const names =
      framework === 'react' ? ['src/main.tsx', 'src/main.jsx'] : ['src/main.ts', 'src/main.js'];
    const main = names.find((name) => existsSync(join(root, name)));
    if (main === undefined) throw new Unsupported(`there is no ${names.join(' or ')}.`);
    const text = read(main)!;
    if (!text.includes("import './statebloom';")) change(main, `import './statebloom';\n${text}`);
  }

  if (framework === 'vue') {
    const names = ['ts', 'mts', 'js', 'mjs'].map((suffix) => `vite.config.${suffix}`);
    const config = names.find((name) => existsSync(join(root, name)));
    const text = config === undefined ? undefined : read(config)!;
    if (text === undefined || (!text.includes('isCustomElement') && !/\bvue\(\)/.test(text))) {
      throw new Unsupported(
        'the Vite config has no plain vue() call. Set template.compilerOptions.isCustomElement for sb- tags in it, then run this again.'
      );
    }
    if (!text.includes('isCustomElement')) {
      change(
        config!,
        text.replace(
          /\bvue\(\)/,
          "vue({\n      template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('sb-') } },\n    })"
        )
      );
    }
  }

  const skill = readFileSync(join(PACKAGE_DIR, 'template/.agents/skills', SKILL), 'utf8');
  create(`.agents/skills/${SKILL}`, skill);
  create(`.claude/skills/${SKILL}`, skill);
  const agents = read('AGENTS.md');
  if (agents === undefined) {
    change('AGENTS.md', `# Notes for coding agents\n\n${AGENTS_SECTION}`);
    create('CLAUDE.md', '@AGENTS.md\n');
  } else if (!agents.includes(AGENTS_HEADING)) {
    change('AGENTS.md', `${agents.trimEnd()}\n\n${AGENTS_SECTION}`);
  }

  return {
    framework,
    tailwind,
    packageManager: detectPackageManager(root, options.userAgent),
    changes,
    install: missing.length > 0,
  };
}

export async function applyAdd(root: string, plan: AddPlan): Promise<void> {
  for (const { path, content } of plan.changes) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
}
