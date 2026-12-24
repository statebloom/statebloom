// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { fileURLToPath } from 'node:url';
import { checkNavCoversPages } from './scripts/lib/docs-nav.mjs';
import { MARKDOWN_SHIKI_CONFIG } from './scripts/lib/code-highlight.mjs';
import { makeCodeBlocksFocusable } from './scripts/lib/focusable-pre.mjs';
import { assertEntryLinks } from './scripts/lib/link-check.mjs';
import { NAV } from './src/nav.mjs';
import { SITE_URL } from './scripts/lib/site-url.mjs';

// The StateBloom public docs site.
// Plain SSG (`output: 'static'`, the default). No framework-renderer integration is added: the
// component demos are embedded via an <iframe> onto the gallery's own already-built, self-contained
// HTML document (see scripts/gen-component-pages.mjs), not as an Astro/framework island, so there is nothing
// here for a renderer adapter to do.
//
// `site` + the `sitemap()` integration: `site` is required for @astrojs/sitemap to emit absolute
// <loc> URLs (and is good practice for any absolute URL Astro generates). The sitemap this
// integration writes (`sitemap-index.xml` at the site root) is what `public/_headers`'
// `Link: rel="sitemap"` entry advertises; see that file's comment.
//
// `compressHTML: true`: Astro 7 defaults to `'jsx'`, which applies React's whitespace rules
// and drops a source line break between text and an inline element, so
// `<code>@statebloom/view</code>` + newline + `are built` was served as `</code>are built` (the
// llms-full.txt text taken from that HTML carried the same join). `true` still compresses, but
// losslessly: it keeps the space a line break stands for. Compression stays on, so page size is
// unchanged. No script in this repository checks a built page or Markdown mirror for a word joined
// to inline code again.
//
// `build.inlineStylesheets: 'never'` and `vite.build.assetsInlineLimit: 0`: by default Astro writes a
// small page stylesheet into a `<style>` element and a small bundled script into an inline
// `<script type="module">`. Both then need a hash or `'unsafe-inline'` in the Content-Security-Policy
// that `public/_headers` sends. Emitting them as same-origin files lets that policy say
// `script-src 'self'` and `style-src 'self'`. scripts/statebloom-guards/docs-site-build-output.mjs
// fails the build when an inline script or style in `dist/` is not covered by the policy.
// `markdown.shikiConfig` highlights the fenced blocks of the generated Markdown pages in the same two
// themes as the hand-written pages' `<CodeBlock>`; both read scripts/lib/code-highlight.mjs.
// `focusablePre` makes every <pre> in the built pages keyboard-focusable (`tabindex="0"`), so a
// keyboard user can scroll a long code line (WCAG 2.1.1). It rewrites the built HTML once, after
// Astro has written it, so it covers the hand-written .astro pages and the Markdown-authored ones
// alike. scripts/statebloom-guards/docs-site-build-output.mjs fails a build where a <pre> lacks it.
const focusablePre = {
  name: 'statebloom-focusable-pre',
  hooks: {
    'astro:build:done': ({ dir }) => makeCodeBlocksFocusable(fileURLToPath(dir)),
  },
};

// `navCoversPages` fails the build when a page under src/pages/ (other than api/** and 404) is not
// in the sidebar data, src/nav.mjs, or an entry there has no page. It runs at the start of
// `astro build`, after the gen:* steps have written the generated pages (tutorial, tokens,
// override-contract). The development server does not run it.
const navCoversPages = {
  name: 'statebloom-nav-covers-pages',
  hooks: {
    'astro:build:start': () =>
      checkNavCoversPages(NAV, fileURLToPath(new URL('./src/pages', import.meta.url))),
  },
};

// `entryLinksExist` fails the build, naming the entry, when a glossary entry or a "How do I…?" row
// links a page, an anchor or a repository file that does not exist (scripts/lib/link-check.mjs reads
// src/pages/ and the repository, not `dist/`; `pnpm run test:guards` runs the same check). It runs
// at the start of `astro build`; the development server does not run it.
const entryLinksExist = {
  name: 'statebloom-entry-links-exist',
  hooks: {
    'astro:build:start': () => assertEntryLinks(),
  },
};

export default defineConfig({
  output: 'static',
  compressHTML: true,
  build: { inlineStylesheets: 'never' },
  markdown: { shikiConfig: MARKDOWN_SHIKI_CONFIG },
  vite: { build: { assetsInlineLimit: 0 } },
  site: SITE_URL,
  integrations: [sitemap(), focusablePre, navCoversPages, entryLinksExist],
});
