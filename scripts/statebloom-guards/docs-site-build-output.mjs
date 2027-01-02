#!/usr/bin/env node
// scripts/statebloom-guards/docs-site-build-output.mjs — the docs site's agent-readiness surface
// landed in a real build: llms.txt, llms-full.txt, _headers, the sitemap index and the per-page
// Markdown mirrors (site/scripts/gen-markdown-mirrors.mjs) are present and non-empty in site/dist/.
// So is 404.html: without it Cloudflare Pages answers an unknown path with the home page and
// status 200. So is gallery/index.html, the component gallery /components/ embeds
// (site/scripts/sync-gallery.mjs copies it from examples/gallery/dist/).
//
// Every HTML page in site/dist/ must have its Markdown mirror next to it: `concepts/index.html`
// needs `concepts.md`, `index.html` needs `index.md`. `404.html` (an error page) and `gallery/`
// (the component gallery's own app) are the exceptions, as they are in the mirror generator.
//
// The guard also checks the security headers in dist/_headers (a Content-Security-Policy with
// `default-src`, `frame-ancestors` and no `'unsafe-inline'` for scripts, `X-Content-Type-Options:
// nosniff` and a `Referrer-Policy`, all under `/*`, the CSP line under Cloudflare Pages' 2,000
// character limit) and that the policy covers the built pages: every inline script, inline style
// element and event-handler attribute in dist/**/*.html must be allowed by a `'sha256-...'` hash in
// the CSP (or, for a style element, `'unsafe-inline'`), so a page that grows an inline script cannot
// ship under a policy that blocks it.
//
// Every docs page (each built HTML file outside gallery/, which is its own app with its own skip
// link) must also keep its bypass block: the first focusable element in <body> is an `<a
// href="#main">`, and the page has a `<main id="main" tabindex="-1">` for it to land on (SC 2.4.1).
//
// Every built <pre> must be keyboard-focusable (`tabindex="0"`), so a code block that overflows
// can be scrolled from the keyboard (SC 2.1.1). The docs site's build sets it
// (site/scripts/lib/focusable-pre.mjs); this guard fails a page the build did not reach.
//
// Every built <pre> of a hand-written page (a built page whose source is site/src/pages/*.astro) must
// carry `data-code`, which only the shared code component (site/src/components/CodeBlock.astro)
// writes, so code on such a page is highlighted and gets its copy button. A page that prints a bare
// <pre> fails. The one exemption is a <pre> marked `data-plain-text`: the starter prompt on the agents
// page, which is text to paste into an agent, not code, and has its own copy button.
//
// Every colour a built code block uses (the `--shiki-light` and `--shiki-dark` custom properties
// Shiki writes) must have at least 4.5:1 contrast (WCAG 1.4.3) against the page background of its
// colour scheme, the two `--docs-bg` values in site/src/layouts/DocsLayout.astro, which is also
// the code block's background. A theme change that brings a weaker colour fails here.
//
// No built page (.html or .md) may contain the text `docgen-example`: the markers around an example
// in its source file (site/scripts/lib/doc-examples.mjs) must not reach a reader.
//
// The search index (Pagefind, `pagefind --site dist`, the last step of the site's `build` script) must
// be in dist/pagefind/: `pagefind.js`, which the header search loads, and at least one index fragment
// (`fragment/*.pf_fragment`), so a build whose index step was dropped or found no page fails here.
//
// Every gallery section has its component page: dist/components/<id>/index.html and its Markdown
// mirror dist/components/<id>.md, for each module in examples/gallery/src/sections/
// (site/scripts/gen-component-pages.mjs writes the pages). It has its conformance page too, at
// dist/conformance/<id>/, under the index at dist/conformance/ (site/scripts/gen-conformance-pages.mjs).
//
// No generated API page (dist/api/**/*.md) may be longer than `MAX_API_PAGE_WORDS` words. The
// generator, site/scripts/gen-api-reference.mjs, fails first on the source it writes; this checks
// the built mirrors, so a page that grew past the limit by another route still fails.
//
// Links. Every `<a href>` of a built page outside gallery/ that points into the site (a path, a
// `#fragment` of the same page, or an absolute URL under the site's address) must name a file in
// dist/, and, when it has a fragment, an element id of that page. A link into gallery/ (the
// component gallery's own app) is checked for its file only. The site URLs written in the files that
// ship with the packages or point readers at the site (`SHIPPED_LINK_FILES`, every package README and
// AGENT_GUIDE.md) are checked the same way, so a page or anchor they name cannot be renamed away.
//
// Length. A page whose `<main>` carries `data-word-limit` (DocsLayout.astro sets it on the
// hand-written pages of the Start, Concepts and Guides groups, and on the conformance pages) may hold
// at most that many words of prose: the text of `<main>` without its code blocks.
//
// Copyright. Every built HTML page outside gallery/ shows the copyright and licence notice
// (site/scripts/lib/copyright.mjs) in its text, with links to the repository's LICENSE and NOTICE, and
// every Markdown mirror, llms.txt and llms-full.txt ends with it. That includes gallery/index.html, to
// which site/scripts/sync-gallery.mjs adds the footer; the gallery's other files are not pages.
//
// Wording. No built page outside gallery/ may contain `WITHDRAWN_TERMS`: names of the application
// StateBloom was extracted from and of its internal design documents, which a reader cannot open.
//
// Adopter pages. The Markdown mirrors of `ADOPTER_PAGES` (the pages about tokens, theming and
// overrides) name no decision record by number, no test or check and no path of this repository:
// what is for maintainers stays in guides/, behind `site:omit` markers. The one exception is the link
// to the decision behind the state hooks.
//
// Usage: node scripts/statebloom-guards/docs-site-build-output.mjs [--root <dir>]
//   (pnpm run check:docs-site-build-output, after pnpm run build:site)
// Exit: 0 every expected file is present and non-empty and the headers cover the pages; 1 a file is
// missing or empty or a header or page violates the policy; 2 there is no site/dist/ to check
// (build the site first).
//
// The Component Reference mirror (reference.md) is expected only where its generator,
// site/scripts/gen-component-reference.mjs, is present. This repository does not ship that generator,
// so here the page is not built or expected.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import {
  COPYRIGHT_MARKDOWN,
  COPYRIGHT_TEXT,
  LICENSE_URL,
  NOTICE_URL,
} from '../../site/scripts/lib/copyright.mjs';
import { loadGallerySections } from '../../site/scripts/lib/gallery-keys.mjs';
import { PUBLIC_REPO, publicSourceUrl } from '../../site/scripts/lib/public-repo.mjs';
import { SITE_URL } from '../../site/scripts/lib/site-url.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { parseOptions, rootFrom, runGuard } from './lib.mjs';

const ROOT_FILES = [
  ['llms.txt', 'dist/llms.txt'],
  ['llms-full.txt', 'dist/llms-full.txt (gen:llms-full)'],
  ['_headers', 'dist/_headers'],
  ['sitemap-index.xml', 'dist/sitemap-index.xml (@astrojs/sitemap)'],
  ['404.html', 'dist/404.html (src/pages/404.astro)'],
  ['gallery/index.html', 'dist/gallery/index.html (sync:gallery, from examples/gallery)'],
];
// Mirrors that must exist even if a page were dropped from the build: the .md-authored pages, three
// converted .astro pages and the API entry points. A page's own mirror is checked for every built
// HTML page by `mirrorProblems`; keep this list in step with site/src/pages.
const MIRROR_SLUGS = [
  'index',
  'agents',
  'concepts',
  'tutorial',
  'tokens',
  'override-contract',
  'conformance',
  'conformance/features',
  // One page or index per package and per subpath entry point; the pages an index splits into
  // depend on the exports, so they are not listed (the word-count check covers them).
  'api/view',
  'api/store',
  'api/boundaries',
  'api/core',
  'api/observe',
  'api/router',
  'api/ui',
  'api/testing',
  'api/devtools',
  'api/vite-plugin',
  'api/view/anchor',
  'api/view/announcer',
  'api/view/async',
  'api/view/content-security-policy',
  'api/view/context',
  'api/view/controllers',
  'api/view/dev',
  'api/view/element',
  'api/view/forms',
  'api/view/growing-rows',
  'api/view/latency-budget',
  'api/view/messages',
  'api/view/overlays',
  'api/view/pre-upgrade',
  'api/view/primitives',
  'api/view/reorder-list',
  'api/view/reorderable-rows',
  'api/view/shadow',
  'api/view/shortcuts',
  'api/view/signals',
  'api/view/table',
  'api/view/virtual-list',
  'api/ui/forms',
];

/** The search index's entry script, under dist/. */
const SEARCH_ENTRY = 'pagefind/pagefind.js';

/** Root-relative files whose docs-site URLs must resolve, besides every package README and
 * AGENT_GUIDE.md (`shippedLinkFiles`). A missing file is skipped. */
const SHIPPED_LINK_FILES = [
  'README.md',
  'site/public/llms.txt',
  'packages/view/skills/statebloom/SKILL.md',
  'packages/create-statebloom/template/.agents/skills/statebloom/SKILL.md',
  'packages/create-statebloom/template/AGENTS.md',
  'packages/create-statebloom/template/README.md',
  'packages/create-statebloom/template-app/README.md',
  'packages/view/src/diagnostic-registry.ts',
];

/** Text no built page may contain, each with what to write instead. */
/** @type {[RegExp, string][]} */
const WITHDRAWN_TERMS = [
  [/\bhost app\b/i, '"host app" (name the application or say "an application")'],
  [/\bAC2\b/, '"AC2" (an internal acceptance-criterion label)'],
  [/§\s?5\.2\b/, '"§5.2" (a section of an internal design document)'],
];

const ADOPTER_PAGES = ['tokens', 'theming', 'overrides', 'override-contract'];
const STATE_HOOKS_DECISION = /** @type {string} */ (
  publicSourceUrl('adrs/0008-headless-state-exposure-styling-contract.md')
);
const OTHER_SITE_URL = new RegExp(
  `https?://(?!${PUBLIC_REPO.slice('https://'.length)})[^\\s)]+`,
  'g'
);
/** What an adopter page may not contain, each with its name. */
/** @type {[RegExp, string][]} */
const MAINTAINER_NOTES = [
  [/\bADR[- ]?\d+/, 'a decision record by number'],
  [/[\w*-]\.(?:test|spec)\.[cm]?[jt]sx?\b|\bcheck:[a-z][\w-]*/, 'a test or check'],
  [
    /(?<![\w@.-])(?:adrs|benchmarks|examples|guides|packages|scripts|site)\/[\w*-][\w.*-]*/,
    'a path',
  ],
];

/** The longest an API page may be, in words (runs of non-whitespace characters). */
const MAX_API_PAGE_WORDS = 5000;

/** The ids of the gallery sections of `root`: one component page each. */
function sectionIds(root) {
  const gallery = join(root, 'examples/gallery');
  return existsSync(join(gallery, 'src/sections'))
    ? loadGallerySections(gallery).sections.map((section) => section.id)
    : [];
}

/** The dist-relative files a build of `root` must produce, with their labels. */
export function expectedFiles(root) {
  const slugs = existsSync(join(root, 'site/scripts/gen-component-reference.mjs'))
    ? [...MIRROR_SLUGS, 'reference']
    : MIRROR_SLUGS;
  return [
    ...ROOT_FILES,
    ...slugs.map((slug) => [`${slug}.md`, `dist/${slug}.md (Markdown mirror)`]),
    ...sectionIds(root).flatMap((id) => [
      [`components/${id}/index.html`, `dist/components/${id}/index.html (component page)`],
      [`components/${id}.md`, `dist/components/${id}.md (Markdown mirror)`],
      [`conformance/${id}/index.html`, `dist/conformance/${id}/index.html (conformance page)`],
      [`conformance/${id}.md`, `dist/conformance/${id}.md (Markdown mirror)`],
    ]),
  ];
}

// Cloudflare Pages rejects a `_headers` line over this length.
const HEADERS_LINE_LIMIT = 2000;
const EXECUTABLE_SCRIPT_TYPES = new Set([
  'module',
  'importmap',
  'text/javascript',
  'application/javascript',
]);

/** The `Name: value` headers under the `/*` block of a Cloudflare Pages `_headers` file. */
function wildcardHeaders(text) {
  const headers = [];
  let inBlock = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      inBlock = line.trim() === '/*';
      continue;
    }
    const colon = line.indexOf(':');
    if (inBlock && colon > 0) {
      headers.push({
        name: line.slice(0, colon).trim().toLowerCase(),
        value: line.slice(colon + 1).trim(),
      });
    }
  }
  return headers;
}

/** The CSP's directives: name => source list. The first occurrence of a name wins, as in a browser. */
function parsePolicy(value) {
  const directives = new Map();
  for (const part of value.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name && !directives.has(name.toLowerCase())) directives.set(name.toLowerCase(), sources);
  }
  return directives;
}

/** The sources of the first of `names` the policy sets, then of `default-src`. */
function effectiveSources(policy, names) {
  for (const name of [...names, 'default-src']) if (policy.has(name)) return policy.get(name);
  return [];
}

const allowsHash = (sources, text) =>
  ['sha256', 'sha384', 'sha512'].some((algorithm) =>
    sources.includes(`'${algorithm}-${createHash(algorithm).update(text).digest('base64')}'`)
  );

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return htmlFiles(path);
    // try/frame/ is not a page: it is the empty document that the editable example of /no-build/
    // loads into its sandboxed frame.
    return entry.name.endsWith('.html') && !path.endsWith(join('try', 'frame', 'index.html'))
      ? [path]
      : [];
  });
}

const FOCUSABLE_TAG =
  /<(?:a|button|input|select|textarea|summary|iframe|audio|video)\b[^>]*>|<[a-z][^>]*\stabindex\s*=\s*["']?\d[^>]*>/i;

const attribute = (tag, name) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
    .exec(tag)
    ?.slice(1)
    .find((value) => value !== undefined);

/** The bypass-block problems of one built docs page, as messages without the page prefix. */
function bypassProblems(html) {
  const problems = [];
  const bodyAt = html.search(/<body\b[^>]*>/i);
  const body = bodyAt < 0 ? html : html.slice(bodyAt);
  const first = FOCUSABLE_TAG.exec(body)?.[0];
  if (!first || !/^<a\b/i.test(first) || attribute(first, 'href') !== '#main')
    problems.push(
      'the first focusable element in <body> is not the skip link (`<a href="#main">`).'
    );
  const main = /<main\b[^>]*>/i.exec(body)?.[0];
  if (!main || attribute(main, 'id') !== 'main' || attribute(main, 'tabindex') !== '-1')
    problems.push('there is no `<main id="main" tabindex="-1">` for the skip link to target.');
  return problems;
}

/** The <pre> elements of one built page that cannot take keyboard focus, as messages. */
function focusProblems(html) {
  const unfocusable = (html.match(/<pre\b[^>]*>/gi) ?? []).filter(
    (tag) => attribute(tag, 'tabindex') !== '0'
  ).length;
  return unfocusable === 0
    ? []
    : [
        `${unfocusable} <pre> element(s) without \`tabindex="0"\`, so their overflow cannot be scrolled from the keyboard (SC 2.1.1); site/scripts/lib/focusable-pre.mjs sets it at build time.`,
      ];
}

/** The dist-relative HTML files built from site/src/pages/*.astro under `root`. */
function handWrittenPages(root) {
  const dir = join(root, 'site/src/pages');
  if (!existsSync(dir)) return new Set();
  return new Set(
    readdirSync(dir)
      .filter((name) => name.endsWith('.astro'))
      .map((name) => name.slice(0, -'.astro'.length))
      .map((slug) => (slug === 'index' || slug === '404' ? `${slug}.html` : `${slug}/index.html`))
  );
}

/** The <pre> elements of one hand-written page that did not come from the shared code component. */
function codeBlockProblems(html) {
  const bare = (html.match(/<pre\b[^>]*>/gi) ?? []).filter(
    (tag) => !/\sdata-code(?=[\s=>/])/i.test(tag) && !/\sdata-plain-text(?=[\s=>/])/i.test(tag)
  ).length;
  return bare === 0
    ? []
    : [
        `${bare} <pre> element(s) without \`data-code\`, so the code is not highlighted and has no copy button; print code with site/src/components/CodeBlock.astro.`,
      ];
}

const EXAMPLE_MARKER = 'docgen-example';
const MIN_CODE_CONTRAST = 4.5;
const LAYOUT = 'site/src/layouts/DocsLayout.astro';

/** The relative luminance (WCAG 2.x) of `#rgb` or `#rrggbb`. */
function luminance(hex) {
  const digits = hex.slice(1);
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits;
  const [red, green, blue] = [0, 2, 4]
    .map((at) => Number.parseInt(full.slice(at, at + 2), 16) / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(a, b) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

/** The code colours of built pages whose contrast against their scheme's page background is under 4.5. */
function codeContrastProblems(root, dist) {
  const layout = join(root, LAYOUT);
  if (!existsSync(layout)) return [];
  const backgrounds = [
    ...readFileSync(layout, 'utf8').matchAll(/--docs-bg:\s*(#[0-9a-f]{3}(?:[0-9a-f]{3})?)\s*;/gi),
  ].map((match) => match[1]);
  if (backgrounds.length < 2)
    return [
      `${LAYOUT}: expected a light and a dark \`--docs-bg\` colour to check code colours against.`,
    ];
  const schemes = [
    ['light', backgrounds[0]],
    ['dark', backgrounds[1]],
  ];
  const failing = new Map();
  for (const file of htmlFiles(dist)) {
    const html = readFileSync(file, 'utf8');
    for (const [scheme, background] of schemes) {
      for (const [, colour] of html.matchAll(
        new RegExp(`--shiki-${scheme}:\\s*(#[0-9a-f]{3}(?:[0-9a-f]{3})?)\\b`, 'gi')
      )) {
        const ratio = contrastRatio(colour, background);
        if (ratio < MIN_CODE_CONTRAST && !failing.has(`${scheme} ${colour}`))
          failing.set(
            `${scheme} ${colour}`,
            `${file.slice(dist.length + 1)}: the ${scheme} code colour ${colour} has ${ratio.toFixed(2)}:1 contrast against ${background}; code text needs ${MIN_CODE_CONTRAST}:1 (WCAG 1.4.3); change the themes in site/scripts/lib/code-highlight.mjs.`
          );
      }
    }
  }
  return [...failing.values()];
}

function markdownFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return markdownFiles(path);
    return entry.name.endsWith('.md') ? [path] : [];
  });
}

/** The Markdown mirrors under `dist/api/` longer than `MAX_API_PAGE_WORDS`, as messages. */
function apiPageLengthProblems(dist) {
  const api = join(dist, 'api');
  if (!existsSync(api)) return [];
  return markdownFiles(api).flatMap((file) => {
    const words = readFileSync(file, 'utf8').match(/\S+/g)?.length ?? 0;
    return words > MAX_API_PAGE_WORDS
      ? [
          `${file.slice(dist.length + 1)}: ${words} words; an API page is at most ${MAX_API_PAGE_WORDS} (site/scripts/gen-api-reference.mjs splits an entry point by export kind).`,
        ]
      : [];
  });
}

/** What the Markdown mirrors of `ADOPTER_PAGES` under `dist` say that only a maintainer needs, as messages. */
function adopterPageProblems(dist) {
  return ADOPTER_PAGES.flatMap((slug) => {
    const file = join(dist, `${slug}.md`);
    if (!existsSync(file)) return [];
    // The copyright line links the repository, and is checked on its own. A path in the address of
    // another site is not a path of this repository.
    const text = readFileSync(file, 'utf8')
      .replace(COPYRIGHT_MARKDOWN, '')
      .replaceAll(STATE_HOOKS_DECISION, '')
      .replaceAll(OTHER_SITE_URL, '');
    return MAINTAINER_NOTES.flatMap(([pattern, name]) => {
      const found = pattern.exec(text);
      return found === null
        ? []
        : [
            `${slug}.md: names ${name} of this repository ("${found[0]}"); a reader of the page cannot use it. Keep it in guides/ behind site:omit.`,
          ];
    });
  });
}

/** The problems of the Pagefind index under `dist`, as messages. */
function searchIndexProblems(dist) {
  const entry = join(dist, SEARCH_ENTRY);
  if (!existsSync(entry) || statSync(entry).size === 0)
    return [
      `${SEARCH_ENTRY}: missing or empty; the site's build script runs \`pagefind --site dist\` after \`astro build\` (site/package.json).`,
    ];
  const fragments = join(dist, 'pagefind/fragment');
  const count = existsSync(fragments)
    ? readdirSync(fragments).filter((name) => name.endsWith('.pf_fragment')).length
    : 0;
  return count === 0
    ? ['pagefind/fragment: no index fragment (*.pf_fragment); the search index is empty.']
    : [];
}

/** The dist-relative path of the Markdown mirror of the built HTML page `page`, or undefined for a page with none. */
function mirrorOf(page) {
  if (page === '404.html' || page.startsWith('gallery/')) return undefined;
  const route = page.replace(/\.html$/, '');
  if (route === 'index') return 'index.md';
  return `${route.endsWith('/index') ? route.slice(0, -'/index'.length) : route}.md`;
}

/** The built HTML pages under `dist` whose Markdown mirror is missing or empty, as messages. */
function mirrorProblems(dist) {
  return htmlFiles(dist).flatMap((file) => {
    const page = file
      .slice(dist.length + 1)
      .split(sep)
      .join('/');
    const mirror = mirrorOf(page);
    if (mirror === undefined) return [];
    const path = join(dist, mirror);
    if (existsSync(path) && statSync(path).size > 0) return [];
    return [
      `${page}: no Markdown mirror at ${mirror}; site/scripts/gen-markdown-mirrors.mjs writes one for every page (npm --prefix site run gen:md-mirrors).`,
    ];
  });
}

/** A script or style with its content, a comment, or a tag, whose name is the second group. */
const MARKUP =
  /<(script|style)\b[\s\S]*?<\/\1\b[^>]*>|<!--(?:-?>|[\s\S]*?--!?>)|<\/?([a-z][\w-]*)[^>]*>/gi;
const INLINE_TAG = /^(?:a|abbr|b|code|em|i|mark|small|span|strong)$/i;

/**
 * The text of an HTML page as a reader sees it: scripts, styles and comments dropped, inline tags
 * removed without a gap and other tags replaced by a space, character references decoded, whitespace
 * collapsed. The markup is read once, so what is left of it cannot join to a tag.
 */
function textOf(html) {
  let text = '';
  let from = 0;
  for (const { 0: markup, 2: tag, index } of html.matchAll(MARKUP)) {
    text += html.slice(from, index) + (INLINE_TAG.test(tag) ? '' : ' ');
    from = index + markup.length;
  }
  return decodeEntities(text + html.slice(from))
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** The built HTML pages under `dist` (gallery/index.html included) that do not show the copyright notice, as messages. */
function htmlCopyrightProblems(dist) {
  return htmlFiles(dist).flatMap((file) => {
    const page = file
      .slice(dist.length + 1)
      .split(sep)
      .join('/');
    if (page.startsWith('gallery/') && page !== 'gallery/index.html') return [];
    const html = readFileSync(file, 'utf8');
    const hrefs = [
      ...html.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi),
    ].map((match) => decodeEntities(match[1] ?? match[2] ?? match[3]));
    const missing = [];
    if (!textOf(html).includes(COPYRIGHT_TEXT)) missing.push(`the text "${COPYRIGHT_TEXT}"`);
    for (const url of [LICENSE_URL, NOTICE_URL])
      if (!hrefs.includes(url)) missing.push(`a link to ${url}`);
    return missing.length === 0
      ? []
      : [
          `${page}: the footer lacks the copyright notice (${missing.join(', ')}); site/src/layouts/DocsLayout.astro and site/scripts/sync-gallery.mjs render it from site/scripts/lib/copyright.mjs.`,
        ];
  });
}

/** The `.md` files under `dist` and the root text files that do not end with the copyright line, as messages. */
function textCopyrightProblems(dist) {
  const files = [
    ...markdownFiles(dist),
    ...['llms.txt', 'llms-full.txt'].map((name) => join(dist, name)).filter(existsSync),
  ];
  return files.flatMap((file) =>
    // llms.txt wraps the line in the markers of its generated region.
    readFileSync(file, 'utf8')
      .replaceAll(/<!-- \/?generated:copyright -->/g, '')
      .trimEnd()
      .endsWith(COPYRIGHT_MARKDOWN)
      ? []
      : [
          `${file.slice(dist.length + 1)}: does not end with the copyright notice line "${COPYRIGHT_MARKDOWN}"; site/scripts/lib/copyright.mjs holds it (gen-markdown-mirrors.mjs, gen-llms-full.mjs and the \`generated:copyright\` region of site/public/llms.txt write it).`,
        ]
  );
}

/** The built pages under `dist` (.html and .md) that contain the example-region marker text. */
function exampleMarkerProblems(dist) {
  return [...htmlFiles(dist), ...markdownFiles(dist)].flatMap((file) =>
    readFileSync(file, 'utf8').includes(EXAMPLE_MARKER)
      ? [
          `${file.slice(dist.length + 1)}: contains the text \`${EXAMPLE_MARKER}\`; print only the code between the markers (site/scripts/lib/doc-examples.mjs), never the markers or the comments about them.`,
        ]
      : []
  );
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** `text` with its HTML character references decoded. */
const decodeEntities = (text) =>
  text.replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === '#')
      return String.fromCodePoint(
        name[1] === 'x' || name[1] === 'X'
          ? Number.parseInt(name.slice(2), 16)
          : Number.parseInt(name.slice(1), 10)
      );
    return ENTITIES[name.toLowerCase()] ?? whole;
  });

/** The site route of the dist-relative HTML file `page`: `a/index.html` -> `/a/`, `index.html` -> `/`. */
const routeOf = (page) =>
  `/${page === 'index.html' ? '' : page.endsWith('/index.html') ? page.slice(0, -'index.html'.length) : page}`;

/** The element ids of each built HTML file, read once per file. */
function idReader() {
  const cache = new Map();
  return (file) => {
    if (!cache.has(file)) {
      const html = readFileSync(file, 'utf8');
      cache.set(
        file,
        new Set(
          [...html.matchAll(/<[a-z][^>]*?\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)].map(
            (match) => decodeEntities(match[1] ?? match[2] ?? match[3])
          )
        )
      );
    }
    return cache.get(file);
  };
}

/**
 * Why the site URL `url` (absolute, under SITE_URL) does not resolve in `dist`, or null when it does.
 * `idsOf` reads a built file's ids.
 */
function brokenSiteLink(dist, url, idsOf) {
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return `${url.pathname} is not a valid path`;
  }
  const candidates = path.endsWith('/')
    ? [`${path}index.html`]
    : [path, `${path}/index.html`, `${path}.html`];
  const found = candidates
    .map((rel) => join(dist, rel))
    .find((file) => existsSync(file) && statSync(file).isFile());
  if (found === undefined) return `${path} is not a page or file of the built site`;
  if (url.hash.length <= 1 || !found.endsWith('.html') || path.startsWith('/gallery/')) return null;
  const id = decodeURIComponent(url.hash.slice(1));
  return idsOf(found).has(id) ? null : `${path} has no element with id "${id}"`;
}

/** The broken internal links of the built pages under `dist` (outside gallery/), as messages. */
function linkProblems(dist) {
  const site = new URL(SITE_URL);
  const idsOf = idReader();
  const problems = [];
  for (const file of htmlFiles(dist)) {
    const page = file
      .slice(dist.length + 1)
      .split(sep)
      .join('/');
    if (page.startsWith('gallery/')) continue;
    const html = readFileSync(file, 'utf8');
    const base = new URL(routeOf(page), site);
    const seen = new Set();
    for (const match of html.matchAll(
      /<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi
    )) {
      const href = decodeEntities(match[1] ?? match[2] ?? match[3]).trim();
      if (href === '' || href === '#' || seen.has(href)) continue;
      seen.add(href);
      let url;
      try {
        url = new URL(href, base);
      } catch {
        problems.push(`${page}: links ${href}, which is not a valid URL.`);
        continue;
      }
      if (url.origin !== site.origin) continue;
      const reason = brokenSiteLink(dist, url, idsOf);
      if (reason !== null) problems.push(`${page}: links ${href}: ${reason}.`);
    }
  }
  return problems;
}

/** The root-relative files whose docs-site URLs `shippedLinkProblems` checks. */
function shippedLinkFiles(root) {
  const packages = join(root, 'packages');
  const perPackage = existsSync(packages)
    ? readdirSync(packages, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? [`packages/${entry.name}/README.md`, `packages/${entry.name}/AGENT_GUIDE.md`]
          : []
      )
    : [];
  return [...new Set([...SHIPPED_LINK_FILES, ...perPackage])].filter((rel) =>
    existsSync(join(root, rel))
  );
}

/** The docs-site URLs in the shipped files under `root` that do not resolve in `dist`, as messages. */
function shippedLinkProblems(root, dist) {
  const idsOf = idReader();
  const pattern = new RegExp(`${SITE_URL.replaceAll('.', String.raw`\.`)}/[^\\s)"'<>\\]\`]*`, 'g');
  return shippedLinkFiles(root).flatMap((rel) => {
    const found = new Set(
      [...readFileSync(join(root, rel), 'utf8').matchAll(pattern)].map(([url]) =>
        url.replace(/[.,;:!?]+$/, '')
      )
    );
    return [...found].flatMap((url) => {
      const reason = brokenSiteLink(dist, new URL(url), idsOf);
      return reason === null ? [] : [`${rel}: links ${url}: ${reason}.`];
    });
  });
}

/** The text of a built page's `<main>` and its attributes, or null when it has none. */
function mainOf(html) {
  const match = /<main\b([^>]*)>([\s\S]*?)<\/main>/i.exec(html);
  return match === null ? null : { tag: `<main${match[1]}>`, body: match[2] };
}

/** The words of prose in the HTML fragment `body`: its text without code blocks, scripts and styles. */
const proseWords = (body) =>
  decodeEntities(
    body.replaceAll(/<(pre|script|style)\b[\s\S]*?<\/\1>/gi, ' ').replaceAll(/<[^>]*>/g, ' ')
  ).match(/\S+/g)?.length ?? 0;

/** A message when `main` holds more words of prose than its `data-word-limit`, without the page prefix. */
function wordLimitProblems(main) {
  const limit = Number(attribute(main.tag, 'data-word-limit'));
  if (!Number.isFinite(limit) || limit <= 0) return [];
  const words = proseWords(main.body);
  return words > limit
    ? [
        `${words} words of prose; a guide or concept page holds at most ${limit} (move a topic to a page of its own and link it).`,
      ]
    : [];
}

/** The withdrawn terms `main` contains, as messages without the page prefix. */
function withdrawnTermProblems(main) {
  const text = decodeEntities(main.body.replaceAll(/<[^>]*>/g, ' '));
  return WITHDRAWN_TERMS.filter(([pattern]) => pattern.test(text)).map(
    ([, name]) => `contains ${name}, which a reader of the docs cannot look up.`
  );
}

/** The problems of every built page under `dist` (focus, code blocks and bypass block), as messages. */
function pageProblems(dist, handWritten) {
  return htmlFiles(dist).flatMap((file) => {
    const page = file.slice(dist.length + 1);
    const html = readFileSync(file, 'utf8');
    const problems = focusProblems(html);
    if (handWritten.has(page)) problems.push(...codeBlockProblems(html));
    if (!page.startsWith('gallery/')) {
      problems.push(...bypassProblems(html));
      const main = mainOf(html);
      if (main !== null) problems.push(...wordLimitProblems(main), ...withdrawnTermProblems(main));
    }
    return problems.map((problem) => `${page}: ${problem}`);
  });
}

/** The policy violations in dist/_headers and the pages under `dist`, as messages. */
function headerProblems(dist) {
  const headersPath = join(dist, '_headers');
  if (!existsSync(headersPath)) return [];
  const headers = wildcardHeaders(readFileSync(headersPath, 'utf8'));
  const valueOf = (name) => headers.find((header) => header.name === name)?.value;
  const problems = [];
  if (valueOf('x-content-type-options')?.toLowerCase() !== 'nosniff')
    problems.push('_headers: `/*` has no `X-Content-Type-Options: nosniff`.');
  if (!valueOf('referrer-policy')) problems.push('_headers: `/*` has no `Referrer-Policy`.');
  const csp = valueOf('content-security-policy');
  if (csp === undefined) {
    problems.push('_headers: `/*` has no `Content-Security-Policy`.');
    return problems;
  }
  if (`  Content-Security-Policy: ${csp}`.length > HEADERS_LINE_LIMIT)
    problems.push(
      `_headers: the Content-Security-Policy line is over ${HEADERS_LINE_LIMIT} characters.`
    );
  const policy = parsePolicy(csp);
  if (!policy.has('default-src'))
    problems.push("_headers: the Content-Security-Policy has no `default-src` (use 'self').");
  if (!policy.has('frame-ancestors'))
    problems.push('_headers: the Content-Security-Policy has no `frame-ancestors`.');
  const scriptSources = effectiveSources(policy, ['script-src-elem', 'script-src']);
  if (scriptSources.includes("'unsafe-inline'") || scriptSources.includes('*'))
    problems.push(
      "_headers: the policy allows any inline or remote script ('unsafe-inline' or *)."
    );
  if (!effectiveSources(policy, ['script-src']).includes("'wasm-unsafe-eval'"))
    problems.push(
      "_headers: the policy's script-src lacks 'wasm-unsafe-eval', which the search index's WebAssembly needs."
    );
  const styleSources = effectiveSources(policy, ['style-src-elem', 'style-src']);
  const handlerSources = effectiveSources(policy, ['script-src-attr', 'script-src']);

  for (const file of htmlFiles(dist)) {
    const page = file.slice(dist.length + 1);
    const html = readFileSync(file, 'utf8');
    for (const [, attributes, body] of html.matchAll(
      /<script\b([^>]*)>([\s\S]*?)<\/script(?:[\s/][^>]*)?>/gi
    )) {
      if (/\ssrc\s*=/i.test(attributes)) continue;
      const type = /\stype\s*=\s*["']?([^"'\s>]+)/i.exec(attributes)?.[1]?.toLowerCase();
      if (type !== undefined && !EXECUTABLE_SCRIPT_TYPES.has(type)) continue;
      if (!allowsHash(scriptSources, body))
        problems.push(
          `${page}: an inline script is not covered by the policy; make it an external file or add 'sha256-${createHash('sha256').update(body).digest('base64')}' to script-src in _headers.`
        );
    }
    for (const [, body] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style(?:[\s/][^>]*)?>/gi)) {
      if (!styleSources.includes("'unsafe-inline'") && !allowsHash(styleSources, body))
        problems.push(
          `${page}: an inline <style> element is not covered by the policy; make it an external file or add 'sha256-${createHash('sha256').update(body).digest('base64')}' to style-src in _headers.`
        );
    }
    if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(html) && !handlerSources.includes("'unsafe-inline'"))
      problems.push(`${page}: an event-handler attribute (on...=) is blocked by the policy.`);
  }
  return problems;
}

function main(argv) {
  const root = rootFrom(parseOptions(argv, ['root']));
  const dist = join(root, 'site/dist');
  if (!existsSync(dist)) {
    console.error(
      `docs-site-build-output: ${dist} does not exist; build the site first (pnpm run build:site).`
    );
    return 2;
  }
  let failed = 0;
  for (const [file, label] of expectedFiles(root)) {
    const path = join(dist, file);
    if (!existsSync(path)) {
      console.log(`FAIL ${label}: missing (${path})`);
      failed += 1;
    } else if (statSync(path).size === 0) {
      console.log(`FAIL ${label}: exists but is empty (${path})`);
      failed += 1;
    } else {
      console.log(`OK ${label}`);
    }
  }
  const problems = [
    ...headerProblems(dist),
    ...pageProblems(dist, handWrittenPages(root)),
    ...exampleMarkerProblems(dist),
    ...htmlCopyrightProblems(dist),
    ...textCopyrightProblems(dist),
    ...codeContrastProblems(root, dist),
    ...searchIndexProblems(dist),
    ...mirrorProblems(dist),
    ...apiPageLengthProblems(dist),
    ...adopterPageProblems(dist),
    ...linkProblems(dist),
    ...shippedLinkProblems(root, dist),
  ];
  for (const problem of problems) console.log(`FAIL ${problem}`);
  if (failed > 0 || problems.length > 0) {
    console.log(
      `FAIL docs-site-build-output: ${failed} expected file(s) missing or empty, ${problems.length} header, inline-content, skip-link, code block, code contrast, example marker, Markdown mirror, copyright notice, search index, page length, wording, adopter page or link problem(s).`
    );
    return 1;
  }
  console.log(
    'OK docs-site-build-output: the agent-readiness surface, the gallery and one page per gallery section are in site/dist/, the security headers cover every page, every page has its skip link, main target, Markdown mirror and copyright notice, every hand-written page prints code through the shared component, its colours have enough contrast, no page shows an example marker, the search index is in place, no page is over its word limit or names a withdrawn term, and every internal link and anchor resolves.'
  );
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('docs-site-build-output', () => main(process.argv.slice(2)));
