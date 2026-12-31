#!/usr/bin/env node
// Proves `create-statebloom --add`. It packs this checkout's packages and, in a new Vite React,
// Vite Vue (each with and without Tailwind for one of them) and Astro project, runs `--add`, pastes
// one <sb-input>, installs from the tarballs, type checks, builds, and drives the built page in
// Chromium: the field has to upgrade, be styled and take text, with nothing on the console. A second
// `--add` has to change nothing. A wrong type on the tag has to fail the React type check.
//
// `pnpm check:create-statebloom-add-smoke`. Needs `pnpm build`, the registry and Playwright's Chromium.
// Scratch content lives under `os.tmpdir()` and is kept when a step fails.
import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  assertBuilt,
  installInApp,
  PACKAGES,
  packPackages,
  repoRoot,
} from './lib/create-local.mjs';
import { runInherit } from './lib/run.mjs';
import { startStaticServer, stopStaticServer } from './lib/static-server.mjs';

const CLI = join(repoRoot, 'packages/create-statebloom/bin/create-statebloom.mjs');
const FIELD = '<sb-input label="Email" name="email"></sb-input>';

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const manifest = (dependencies, devDependencies) =>
  json({ name: 'app', private: true, type: 'module', dependencies, devDependencies });
const indexHtml = (entry) =>
  `<!doctype html>\n<html lang="en"><head><meta charset="UTF-8"><title>app</title><link rel="icon" href="data:,"></head>\n` +
  `<body><div id="root"></div><script type="module" src="${entry}"></script></body></html>\n`;
const tsconfig = (compilerOptions) =>
  json({
    compilerOptions: {
      lib: ['ESNext', 'DOM', 'DOM.Iterable'],
      module: 'ESNext',
      moduleResolution: 'bundler',
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      target: 'ESNext',
      types: ['vite/client'],
      ...compilerOptions,
    },
    include: ['src'],
  });

const react = (tailwind) => ({
  files: {
    'package.json': manifest(
      { react: '^19.3.0', 'react-dom': '^19.3.0' },
      {
        '@types/react': '^19.3.0',
        '@types/react-dom': '^19.3.0',
        '@vitejs/plugin-react': '^6.0.0',
        typescript: '^5.9.3',
        vite: '^8.0.0',
        ...(tailwind && { '@tailwindcss/vite': '^4.3.0', tailwindcss: '^4.3.0' }),
      }
    ),
    'tsconfig.json': tsconfig({ jsx: 'react-jsx' }),
    'vite.config.ts':
      `import react from '@vitejs/plugin-react';\n` +
      (tailwind ? `import tailwind from '@tailwindcss/vite';\n` : '') +
      `import { defineConfig } from 'vite';\n` +
      `export default defineConfig({ plugins: [react()${tailwind ? ', tailwind()' : ''}] });\n`,
    'index.html': indexHtml('/src/main.tsx'),
    'src/main.tsx':
      `import { createRoot } from 'react-dom/client';\n` +
      (tailwind ? `import './index.css';\n` : '') +
      `createRoot(document.getElementById('root')!).render(${FIELD.replace('></sb-input>', ' />')});\n`,
    ...(tailwind && { 'src/index.css': `@import 'tailwindcss';\n` }),
  },
  check: ['tsc'],
});

const PROJECTS = {
  react: react(false),
  'react-tailwind': react(true),
  vue: {
    files: {
      'package.json': manifest(
        { vue: '^3.5.0' },
        {
          '@vitejs/plugin-vue': '^6.0.0',
          typescript: '^5.9.3',
          vite: '^8.0.0',
          'vue-tsc': '^3.0.0',
        }
      ),
      'tsconfig.json': tsconfig({}),
      'vite.config.ts':
        `import vue from '@vitejs/plugin-vue';\nimport { defineConfig } from 'vite';\n` +
        `export default defineConfig({ plugins: [vue()] });\n`,
      'index.html': indexHtml('/src/main.ts'),
      'src/env.d.ts':
        `declare module '*.vue' {\n  import type { Component } from 'vue';\n` +
        `  const component: Component;\n  export default component;\n}\n`,
      'src/App.vue': `<script setup lang="ts"></script>\n<template>\n  ${FIELD}\n</template>\n`,
      'src/main.ts': `import { createApp } from 'vue';\nimport App from './App.vue';\ncreateApp(App).mount('#root');\n`,
    },
    check: ['vue-tsc'],
  },
  astro: {
    files: {
      'package.json': manifest(
        { astro: '^7.0.0' },
        { '@astrojs/check': '^0.9.0', typescript: '^5.9.3' }
      ),
      'tsconfig.json': json({
        extends: 'astro/tsconfigs/strict',
        include: ['.astro/types.d.ts', 'src'],
      }),
      'src/pages/index.astro':
        `<html lang="en">\n<head><meta charset="utf-8"><title>app</title><link rel="icon" href="data:,"></head>\n` +
        `<body>\n  ${FIELD}\n</body>\n</html>\n`,
    },
    check: ['astro', 'check'],
  },
};

async function addStateBloom(projectDir) {
  const result = spawnSync('node', [CLI, '--add', '--yes', '--no-install', projectDir], {
    encoding: 'utf8',
  });
  process.stdout.write(`${result.stdout}${result.stderr}`);
  if (result.status !== 0) throw new Error(`--add failed in ${projectDir}`);
  return result.stdout;
}

/** Stands the tarballs in for the registry, which has no StateBloom package yet. */
async function pin(projectDir, tarballs) {
  const lines = PACKAGES.map(
    ({ name }) => `  ${JSON.stringify(name)}: ${JSON.stringify(`file:${tarballs[name]}`)}`
  );
  await writeFile(
    join(projectDir, 'pnpm-workspace.yaml'),
    `packages: []\nallowBuilds:\n  esbuild: true\n  sharp: false\noverrides:\n${lines.join('\n')}\n`
  );
}

async function checkPage(projectDir) {
  const server = await startStaticServer(join(projectDir, 'dist'));
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const problems = [];
    page.on('pageerror', (error) => problems.push(String(error)));
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type())) problems.push(message.text());
    });
    await page.goto(`${origin}/index.html`);
    const input = page.getByLabel('Email');
    await input.fill('maya@example.com', { timeout: 10_000 });
    // oxlint-disable no-undef -- runs in the browser page
    const { border, height } = await input.evaluate((element) => {
      const box = element.closest('sb-input') ?? element;
      const bordered = [element, ...box.querySelectorAll('*')].find(
        (node) => Number.parseFloat(getComputedStyle(node).borderTopWidth) > 0
      );
      return {
        border: bordered !== undefined,
        height: (bordered ?? element).getBoundingClientRect().height,
      };
    });
    // oxlint-enable no-undef
    // An unstyled `<input>` is about 22px high; the field's default size is 40px.
    if (!border || height < 36) problems.push(`the field is not styled (height ${height})`);
    if (problems.length > 0) throw new Error(problems.join('\n'));
  } finally {
    await browser.close();
    await stopStaticServer(server);
  }
}

async function main() {
  const only = process.argv.slice(2);
  await assertBuilt();
  const scratch = await mkdtemp(join(tmpdir(), 'statebloom-add-smoke-'));
  console.log(`[add-smoke] ${scratch}`);
  await mkdir(join(scratch, 'packs'));
  const tarballs = await packPackages(join(scratch, 'packs'));
  for (const [name, { files, check }] of Object.entries(PROJECTS)) {
    if (only.length > 0 && !only.includes(name)) continue;
    console.log(`\n[add-smoke] ${name}`);
    const projectDir = join(scratch, name);
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(projectDir, path)), { recursive: true });
      await writeFile(join(projectDir, path), content);
    }
    await addStateBloom(projectDir);
    if (!(await addStateBloom(projectDir)).includes('Nothing to change')) {
      throw new Error(`a second --add changed ${name}`);
    }
    await pin(projectDir, tarballs);
    installInApp(projectDir);
    const exec = (...args) => runInherit('pnpm', ['exec', ...args], projectDir);
    exec(...check);
    if (name === 'react') {
      const main = join(projectDir, 'src/main.tsx');
      const source = await readFile(main, 'utf8');
      await writeFile(main, source.replace('name="email"', 'name="email" required="yes"'));
      if (spawnSync('pnpm', ['exec', 'tsc'], { cwd: projectDir }).status === 0) {
        throw new Error('a wrong option type on <sb-input> passed the type check');
      }
      await writeFile(main, source);
    }
    exec(...(name === 'astro' ? ['astro', 'build'] : ['vite', 'build']));
    await checkPage(projectDir);
    console.log(`[add-smoke] ${name}: OK`);
  }
  await rm(scratch, { recursive: true, force: true });
}

main().catch((error) => {
  console.error(
    `create-statebloom-add smoke failed: ${error instanceof Error ? error.message : error}`
  );
  process.exitCode = 1;
});
