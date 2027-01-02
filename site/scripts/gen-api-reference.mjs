#!/usr/bin/env node
// gen-api-reference.mjs
//
// Renders the site's generated doc pages: the API reference (src/pages/api/**, for each package in
// `PACKAGES` and each entry in `SUBPATHS`) and the tutorial (src/pages/tutorial.md, from
// guides/one-spectrum-tutorial.md). A reference page is the exports first, extracted by a real type
// checker (`lib/ts-extract.mjs`; see its header), under a one-line link to the package README: the
// README prose is not copied into the page. Background: site/README.md, "How the API reference is
// generated".
//
// Page layout. An entry point (a package's `src/index.ts`, or a subpath of `SUBPATHS`) is one page
// at `/api/<pkg>/` (or `/api/<pkg>/<subpath>/`) when its entries fit `PAGE_WORD_BUDGET` words. When
// they do not, that route becomes an index that lists every export with a link to its entry, and
// the entries move to one page per export kind below it (`functions`, `classes`, `types`,
// `constants`). A kind that is still too long is split by the source file that defines each export
// (`functions/define-view`). A page name never depends on the other exports, so an export keeps its
// URL unless it moves kind or file, which matters because `statebloom-help` prints these URLs from
// an installed version. No generated API page may exceed `MAX_PAGE_WORDS` words; the run fails and
// lists the pages that do (the remedy is to split the source file).
//
// It also writes packages/<pkg>/API.md for each package in `TARBALL_API_MD`, the whole export
// reference in one file for that package's tarball, and packages/view/help-exports.json, the export
// index `statebloom-help` (shipped in the @statebloom/view tarball) reads offline: one record per
// export of each package entry point, with kind, signature, first doc paragraph and the link to its
// API reference entry.
//
// Usage: `npm run gen:api` (in `site/`), then `npx astro build`. A build-time step, like
// sync-gallery.mjs: all output is generated and gitignored, never committed or edited by hand.
// Exit: 0 on success; 1 on any failure, with every `missingDocs`, `brokenLinks` and over-long page
// listed.
//
// Rules (also stated for readers in CONTRIBUTING.md, "The API reference"):
//   - Every exported symbol in a covered barrel/subpath resolves a non-empty doc comment from
//     (a) JSDoc on its own declaration, (b) the barrel's one-line comment on the re-export, or
//     (c) only for files in `AC4_PRIMARY_EXPORTS`, the module-header prose rendered inline for that
//     file's primary export. Exceptions go in `KNOWN_UNDOCUMENTED_EXPORTS`.
//   - Every rewritten relative link resolves to a known in-site route or a real repo path.
//   - The tutorial is outside the doc-comment rule: it is prose, not a package surface.
//   - API.md has no Astro frontmatter. `scripts/check-pack.mjs` checks it is in each
//     tarball but never runs this script; regenerate it before that check.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectExamples } from './lib/doc-examples.mjs';
import { exportAnchors, markdownSlug } from './lib/markdown-headings.mjs';
import { SITE_URL } from './lib/site-url.mjs';
import { extractExports, loadPackageProgram } from './lib/ts-extract.mjs';
import { publicSourceUrl, sourceLink } from './lib/public-repo.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(SITE_ROOT, '..');
const PACKAGES_DIR = path.join(REPO_ROOT, 'packages');
const OUT_DIR = path.join(SITE_ROOT, 'src', 'pages', 'api');
const TUTORIAL_SRC_REPO_RELATIVE = 'guides/one-spectrum-tutorial.md';
const TUTORIAL_OUT = path.join(SITE_ROOT, 'src', 'pages', 'tutorial.md');

// Directory names under packages/; each directory is `@statebloom/<name>`. Every package here gets an
// API page. `create-statebloom` (a scaffolder with no importable API), `template-check` and `mcp` (commands) and
// `@statebloom/lint-preset` (an ESLint configuration) are not listed: they export no runtime or type surface to document, and
// the API index says so.
const PACKAGES = [
  'view',
  'store',
  'boundaries',
  'core',
  'observe',
  'router',
  'ui',
  'testing',
  'devtools',
  'vite-plugin',
];

// The packages whose tarball carries API.md (their `package.json` `files` lists it, and
// `scripts/lib/generated.mjs` and `scripts/check-pack.mjs` check it).
const TARBALL_API_MD = new Set(['view', 'store', 'boundaries', 'core', 'observe']);

/** The published npm name of a package directory under packages/. */
const npmNameOf = (pkg) => `@statebloom/${pkg}`;

// Adopter-facing subpath entry points beyond a package's root, from that package's `package.json`
// `exports` map (not README prose, which only names them). `@statebloom/view/bundle` is excluded: its
// README calls it "discouraged... not for production", so this reference does not present it as a
// first-class entry point. `@statebloom/store/internal` is excluded too: it promises no stability (ADR-0044 §4). `@statebloom/ui/*` (any built module) and `@statebloom/testing/setup` (a
// module with side effects and no exports of its own to list) have no page of their own.
const SUBPATHS = {
  view: [
    { entryRelative: 'src/primitives.ts', slug: 'primitives', summary: 'The headless elements that are part of the page: accordion, radio group, toggle group and split pane, and `CompoundHostElement` to build one of your own.' },
    { entryRelative: 'src/async.ts', slug: 'async', summary: 'Work that finishes later: `createAsyncResource`, `createAbortHandle`, `createLazyComponent`, `createDebouncedCallback` and `createFrameWriter`.' },
    { entryRelative: 'src/controllers.ts', slug: 'controllers', summary: 'The Reactive Controller protocol: `ReactiveController`, `ReactiveControllerHost`, `MountHost`, its `MountHostFlushLoopError` and `RovingTabindexController`.' },
    { entryRelative: 'src/dev.ts', slug: 'dev', summary: 'Development tools: the render profiler, the inspection of `defineView` instances and hot reload. `@statebloom/devtools` and `@statebloom/vite-plugin` use it.' },
    { entryRelative: 'src/pre-upgrade.ts', slug: 'pre-upgrade', summary: '`preUpgradeCss`, which writes the stylesheet for the time before the elements are defined, under a tag prefix of your own.' },
    { entryRelative: 'src/signals-entry.ts', slug: 'signals', summary: 'The whole reactivity core without the renderer: `signal`/`computed`/`effect`/`batch`/`untrack`, the inspection functions and `keyedMap`.' },
    { entryRelative: 'src/element.ts', slug: 'element', summary: 'What the elements of `@statebloom/ui` are made with: `declareElement`, `declaredElement`, `declaredOptions` and `elementFactory`. One declaration gives an element its attributes, properties, option types, factory and manifest entry. For an element written by hand, `upgradeProperties`, `setDefaultDisplay`, `getTagPrefix`, `iconClass` and the `MOTION_*` timing tokens.' },
    { entryRelative: 'src/messages.ts', slug: 'messages', summary: 'The message catalog: every text the elements show or announce as the typed `MessageCatalog`, `provideMessages` and `messageLocale` to translate it, and `messageSource` for an element of your own.' },
    { entryRelative: 'src/content-security-policy.ts', slug: 'content-security-policy', summary: 'The Content-Security-Policy StateBloom is tested under, for a page and for a store worker. It imports nothing, so a build or server config can load it.' },
    { entryRelative: 'src/latency-budget.ts', slug: 'latency-budget', summary: 'The `measureBudget`/`assertWithinBudget` timing-budget gate, standalone and engine-free.' },
    { entryRelative: 'src/forms/index.ts', slug: 'forms', summary: 'The day-one form primitives — `field`/`fieldA11y`, `fieldArray`, `formErrorSummary`, `formControl`, `FormAssociatedElement`.' },
    { entryRelative: 'src/virtual-list-entry.ts', slug: 'virtual-list', summary: 'The `createVirtualList` renderer, the `<sb-virtual-list>` element over it, and `bindProjection`, which feeds either from a live query.' },
    { entryRelative: 'src/table-entry.ts', slug: 'table', summary: 'The headless `createTable`, the `<sb-table>` element over it and the opt-in `applyTableQuery` row model.' },
    { entryRelative: 'src/growing-rows.ts', slug: 'growing-rows', summary: '`enableGrowingRows`, for lists and tables whose rows are as high as their text (`rowHeight: \'auto\'`).' },
    { entryRelative: 'src/reorderable-rows.ts', slug: 'reorderable-rows', summary: '`enableReorderableRows`, for lists and tables whose rows the user moves (`reorderColumn`). Loads `@floating-ui/dom`.' },
    { entryRelative: 'src/reorder-list.ts', slug: 'reorder-list', summary: 'The `<sb-reorder-list>` element: your own `<ul>` or `<ol>`, with items the user can move by a menu and by the keyboard. Loads `@floating-ui/dom`.' },
    { entryRelative: 'src/shadow.ts', slug: 'shadow', summary: '`shadowRoot`, for the `shadow` option of `defineView`: a component with a shadow root, live slots and styles of its own.' },
    { entryRelative: 'src/shortcuts.ts', slug: 'shortcuts', summary: 'Keyboard shortcuts of an application: `bindShortcuts`, and `shortcutText` and `shortcutAria` for the text to show.' },
    { entryRelative: 'src/context.ts', slug: 'context', summary: 'The Context Protocol pair: `createContext`, `ContextProvider`, `ContextConsumer`, `ContextRequestEvent` and `consume`.' },
    { entryRelative: 'src/announcer.ts', slug: 'announcer', summary: 'The screen-reader announcer: `announce`, `mountAnnouncer`, `unmountAnnouncer` and their options and timing constants.' },
    { entryRelative: 'src/anchor-controller.ts', slug: 'anchor', summary: 'Anchored positioning: `AnchorController`, its engine and options, and `Placement`. Loads `@floating-ui/dom`.' },
    { entryRelative: 'src/overlays/index.ts', slug: 'overlays', summary: 'The headless overlay shells — `DialogElement`, `PopoverElement`, `TooltipElement`, `MenuElement`, `ToasterElement`, `ComboboxElement`, `SelectElement`.' },
  ],
  store: [
    { entryRelative: 'src/worker.ts', slug: 'worker', summary: 'What the module of a store worker imports beside the root: `createStoreCore`, `runStoreCore`, `createQueryBuilder` and their types.' },
  ],
  ui: [
    { entryRelative: 'src/forms/index.ts', slug: 'forms', summary: 'The schema-driven form composer: `declarativeForm`, `DeclarativeFormElement` and `defineDeclarativeForm`. Separate from the root so a form that renders the input primitives sits above them.' },
  ],
};

// The packages whose root entry is a core and whose subpaths are advanced subjects. Each export of one is
// marked `core` (the root exports it) or `advanced` on its page, in API.md and in the help index.
const CORE_PACKAGES = new Set(['view']);

// A page holds at most this many estimated words of export entries; an entry point over it is split
// by kind. The limit is below `MAX_PAGE_WORDS` to leave room for a page's heading and intro.
const PAGE_WORD_BUDGET = 4300;

// No generated API page may be longer than this (words in the written file, frontmatter included).
const MAX_PAGE_WORDS = 5000;

// How a split entry point groups its exports into pages, in page order.
const KIND_GROUPS = [
  { kinds: ['function'], label: 'Functions', slug: 'functions' },
  { kinds: ['class'], label: 'Classes', slug: 'classes' },
  { kinds: ['interface', 'type'], label: 'Types', slug: 'types' },
  { kinds: ['const'], label: 'Constants', slug: 'constants' },
  { kinds: ['unresolved'], label: 'Other exports', slug: 'other' },
];


// The interactive primitives whose own module-header comment carries the WAI-ARIA
// role/keyboard-model/focus-behaviour prose no per-symbol JSDoc captures. Keyed by the file's path
// relative to `packages/view/src/`; the value is the exported symbol that comment block is
// attached to when this script renders it (once per file, under that symbol's entry).
const AC4_PRIMARY_EXPORTS = new Map([
  ['overlays/combobox.ts', 'ComboboxElement'],
  ['overlays/select.ts', 'SelectElement'],
  ['overlays/menu.ts', 'MenuElement'],
  ['overlays/dialog.ts', 'DialogElement'],
  ['overlays/popover.ts', 'PopoverElement'],
  ['overlays/tooltip.ts', 'TooltipElement'],
  ['overlays/toaster.ts', 'ToasterElement'],
  ['radio-group.ts', 'RadioGroupElement'],
  ['toggle-group.ts', 'ToggleGroupElement'],
  ['accordion.ts', 'AccordionElement'],
  ['table.ts', 'createTable'],
]);

// Exports allowed to lack a doc comment. Any export not listed here, including a new export added
// to a listed file, fails the build without one. Keyed `<repo-relative source file>#<export name>`
// so a rename or removal cannot accidentally exempt an unrelated symbol. Remove an entry once that
// export gets a real doc comment.
const KNOWN_UNDOCUMENTED_EXPORTS = new Set([]);

// Collected across the whole run, reported together, then fail() once at the end.
const missingDocs = [];
const brokenLinks = [];

function fail(message) {
  console.error(`\nFAIL ${message}\n`);
  process.exit(1);
}

// ── Relative link rewriting (the tutorial page) ──────────────────────────────

/**
 * Rewrite a doc's relative markdown links so nothing 404s once the doc is copied onto the site.
 * `baseDir` is the source file's own directory, given repo-root-relative in POSIX form (e.g.
 * `'packages/view'` for a package README, `'guides'` for the tutorial doc). Every
 * relative link in `markdown` is resolved against it to get a repo-relative target, then mapped to
 * a GitHub URL on `main` (or a site route for the two designer docs, in gen-designer-docs.mjs).
 *
 * Absolute URLs, in-page anchors (`#...`), and site-root-relative links (`/...`) pass through
 * untouched. Everything else is assumed to be a real in-repo relative path. Resolving it against
 * `baseDir` (rather than pattern-matching the raw `../`/`./` prefix) is what lets one function
 * serve both the packages/<pkg>/ directory depth and the guides directory's. Every such target is
 * checked to exist in the repo (or be a known in-site route); a target that resolves to neither is
 * recorded in `brokenLinks` instead of being shipped as a 404.
 */
function rewriteRelativeLinks(markdown, baseDir) {
  return markdown.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, text, url) => {
    if (/^https?:\/\//.test(url) || url.startsWith('#') || url.startsWith('/')) return whole;
    const [pathPart, hash] = url.split('#');
    const hashSuffix = hash ? `#${hash}` : '';

    const resolved = path.posix.normalize(path.posix.join(baseDir, pathPart)).replace(/\/$/, '');

    if (!existsSync(path.join(REPO_ROOT, resolved))) {
      brokenLinks.push({ resolved, sourceContext: baseDir, text });
      // Still emit a link (a GitHub blob URL) rather than leaving a dangling relative path in the
      // generated output. The build fails on this below regardless, but whoever diagnoses the
      // failure benefits from seeing what the broken link would have pointed at.
    }

    if (resolved.startsWith('examples/')) {
      return sourceLink(text, resolved, { tree: true });
    }

    // Everything else in-repo (docs/, apps/, a non-README package file, ...) that is not otherwise
    // covered goes to GitHub rather than shipping a 404 for a page this site does not publish.
    return sourceLink(text, resolved, { suffix: hashSuffix });
  });
}

// ── Doc-comment rendering ────────────────────────────────────────────────────

/** Render a checker-extracted JSDoc comment as markdown: `{@link Target}`/`{@link Target label}` tags
 * become inline code, never an unverified hyperlink (the link policy forbids shipping a cross-link
 * this script has not checked resolves anywhere, and a same-page anchor slug is not reliably
 * predictable without re-parsing Astro's own heading-id output). Multi-paragraph text (a blank
 * comment line in the source) is preserved as real markdown paragraph breaks, so the comment is
 * rendered in full and never truncated to a summary line. A tag named outside code marks is text: in
 * markdown it would be an element, and an unclosed `<button>` takes in the rest of the page. */
function formatDocComment(text) {
  if (!text) return '';
  return text
    .replace(/\{@link\s+([^\s}]+)(?:\s+([^}]+))?\}/g, (whole, target, label) => {
      return `\`${label ?? target}\``;
    })
    .replace(/(```[\s\S]*?```|`[^`]*`)|<(?=[a-z/!])/gi, (whole, code) => code ?? '&lt;');
}

// ── Per-export markdown rendering ────────────────────────────────────────────

function githubLinkFor(entry) {
  if (entry.isExternal || !entry.sourceFile) return null;
  const lineSuffix = entry.sourceLine ? `#L${entry.sourceLine}` : '';
  return publicSourceUrl(entry.sourceFile, { suffix: lineSuffix });
}

/**
 * Render one export's full entry: a heading, its fenced signature block (generics, parameter
 * names/types/defaults, option fields, return type, read straight off the resolved declaration),
 * its full doc comment, a source link, a module-design-context note (once per file, when that
 * file's header carries design/rationale prose its own JSDoc does not), an accessibility /
 * keyboard-model block (once per file, for the files in `AC4_PRIMARY_EXPORTS`, inlining the full
 * module-header text, since that text is the point there), and a compiled, tested example when one
 * is registered for this export's name.
 */
function renderEntry(entry, ctx) {
  const out = [];
  const kindLabel = entry.kind === 'unresolved' ? 'unresolved' : entry.kind;
  const level = entry.level === undefined ? '' : `, ${entry.level}`;
  out.push(`### \`${entry.name}\``, '', `_${kindLabel}${level}_`, '');

  out.push('```ts', entry.signatureLines.join('\n'), '```', '');

  // Primary exports in `AC4_PRIMARY_EXPORTS` document their own class via the full module-header
  // block rendered below, so skip the "no doc comment" placeholder right above it for those
  // entries.
  const ac4Name = ctx.ac4PrimaryByFile.get(entry.sourceFile);
  const isAc4Primary = ac4Name === entry.name;

  const doc = formatDocComment(entry.docComment);
  if (doc) {
    out.push(doc, '');
  } else if (!isAc4Primary) {
    out.push('_(no doc comment)_', '');
  }

  const link = githubLinkFor(entry);
  if (link) {
    out.push(`**Source:** [\`${entry.sourceFile}:${entry.sourceLine}\`](${link})`, '');
  } else if (entry.isExternal) {
    out.push(`**Source:** re-exported from the [\`${entry.externalPackage}\`](https://www.npmjs.com/package/${entry.externalPackage}) package — see its own documentation.`, '');
  } else if (entry.sourceFile) {
    out.push(`**Source:** ${sourceLink(`\`${entry.sourceFile}\``, entry.sourceFile)} _(compiled output remapped to real source; exact line unavailable)_`, '');
  }

  // Render the file's full module header, once, under its designated primary export.
  if (isAc4Primary && !ctx.ac4Rendered.has(entry.sourceFile)) {
    ctx.ac4Rendered.add(entry.sourceFile);
    out.push(
      '#### Accessible role, keyboard interaction, and focus behavior',
      '',
      "_Generated from this file's own module-header comment — not paraphrased:_",
      '',
      '> ' + formatDocComment(entry.moduleHeader.text).split('\n').join('\n> '),
      ''
    );
  } else if (
    (entry.moduleHeader?.hasDesignMarker || entry.moduleHeader?.designNotes) &&
    !ctx.ac2Noted.has(entry.sourceFile)
  ) {
    // This file's design/lifecycle/ownership rationale lives in its header, its package's DESIGN.md
    // section, or both, and no per-symbol doc repeats it; link to each, once per file.
    ctx.ac2Noted.add(entry.sourceFile);
    const places = [];
    if (entry.moduleHeader.hasDesignMarker) {
      places.push(`the header of ${sourceLink(`\`${entry.sourceFile}\``, entry.sourceFile)}`);
    }
    const notes = entry.moduleHeader.designNotes;
    if (notes) {
      places.push(
        sourceLink(`\`${notes.path}\` § \`${notes.heading}\``, notes.path, { suffix: `#${markdownSlug(notes.heading)}` })
      );
    }
    out.push(
      `**Design context:** the rationale beyond this entry's own doc comment is in ${places.join(' and ')}.`,
      ''
    );
  }

  // A compiled, tested example, when one is registered for this export's name.
  const example = ctx.examples.get(entry.name);
  if (example) {
    out.push(
      '#### Example (compiled & tested — extracted verbatim, not hand-typed)',
      '',
      `Sourced from ${sourceLink(`\`${example.repoRelativePath}:${example.startLine}-${example.endLine}\``, example.repoRelativePath, { suffix: `#L${example.startLine}-L${example.endLine}` })} — ${example.note}`,
      '',
      '```ts',
      example.code,
      '```',
      ''
    );
  }

  // Doc-coverage check.
  const key = entry.sourceFile ? `${entry.sourceFile}#${entry.name}` : null;
  if (ctx.report && !entry.docComment && ac4Name !== entry.name && !entry.isExternal) {
    if (!key || !KNOWN_UNDOCUMENTED_EXPORTS.has(key)) {
      missingDocs.push({ file: ctx.pageLabel, key: key ?? entry.name, name: entry.name });
    }
  }

  return out.join('\n');
}

/** Words as `wc -w` counts them: runs of non-whitespace characters. */
function wordCount(text) {
  return text.match(/\S+/g)?.length ?? 0;
}

/** Render-time state for one page (or for one throwaway estimate when `report` is false, so an
 * estimate never records a missing doc comment). */
function makeCtx(pageLabel, examples, report) {
  const ac4PrimaryByFile = new Map(
    [...AC4_PRIMARY_EXPORTS].map(([rel, name]) => [`packages/view/src/${rel}`, name])
  );
  return { ac2Noted: new Set(), ac4PrimaryByFile, ac4Rendered: new Set(), examples, pageLabel, report };
}

function renderExportsSection(pageLabel, entries, examples, sourceRepoRelativeForLink, { report = true } = {}) {
  const ctx = makeCtx(pageLabel, examples, report);

  const byKind = {};
  for (const e of entries) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
  const kindCounts = [
    ['function', 'functions'],
    ['class', 'classes'],
    ['interface', 'interfaces'],
    ['type', 'type aliases'],
    ['const', 'consts'],
    ['unresolved', 'unresolved'],
  ]
    .filter(([kind]) => byKind[kind] > 0)
    .map(([kind, label]) => `${byKind[kind]} ${label}`)
    .join(', ');

  const toc = entries
    .map((e) => `\`${e.name}\``)
    .join(', ');

  const body = entries.map((e) => renderEntry(e, ctx)).join('\n---\n\n');

  return [
    '## Public exports (generated)',
    '',
    `Derived from ${sourceLink(`\`${sourceRepoRelativeForLink}\``, sourceRepoRelativeForLink)} ` +
      `by \`site/scripts/gen-api-reference.mjs\` (via a real TypeScript-Compiler-API type checker) ` +
      `on every site build — signatures, generics, option fields, and return types are read off the ` +
      `actual resolved declaration, never hand-transcribed, so this section cannot drift from the ` +
      `package's real exports. ${entries.length} exports (${kindCounts}).`,
    '',
    `_All exports on this page: ${toc}_`,
    '',
    '---',
    '',
    body,
    '',
  ].join('\n');
}

// ── Page planning ────────────────────────────────────────────────────────────

const byNameLowercase = (a, b) => {
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
};

/** The page-name slug of the module that defines `entry`: its path below `packages/<pkg>/src/`
 * without the extension, `/` turned into `-` (`overlays/combobox.ts` -> `overlays-combobox`). */
function moduleOf(pkg, entry) {
  const file = entry.sourceFile ?? 'external';
  const rel = file
    .replace(new RegExp(`^packages/${pkg}/src/`), '')
    .replace(/^packages\//, '')
    .replace(/\.d\.ts$|\.[cm]?[jt]sx?$/, '');
  return { file, slug: rel.replace(/[^A-Za-z0-9_]+/g, '-').replace(/^-|-$/g, '').toLowerCase() };
}

/**
 * How an entry point's exports divide into pages. Each item is a leaf page `{ entries, label,
 * slug }` or a kind index `{ index: true, label, leaves, slug }`; `slug` is the path below the
 * entry point's route. One leaf with a `null` slug when every entry fits `PAGE_WORD_BUDGET` (the
 * entry point is a single page). Otherwise one page per export kind, sorted by name, at `<kind>`.
 * A kind that alone is over the budget becomes an index at `<kind>` over one page per source module
 * that defines its exports, at `<kind>/<module>`. A page name is the kind and, for a long kind, the
 * defining module's file name: it does not depend on the other exports, so an export's page changes
 * only when it moves to another kind or file (or its kind crosses the budget). A module whose
 * exports alone are over the budget fails the run at the page-length check: split the module. An
 * entry's size is its rendering on a page of its own, which counts the once-per-file notes every
 * time, so it never underestimates the page it lands on.
 */
function planParts(pkg, entries, examples) {
  const cost = new Map(
    entries.map((e) => [e, wordCount(renderEntry(e, makeCtx('estimate', examples, false)))])
  );
  const wordsOf = (list) => list.reduce((n, e) => n + cost.get(e), 0);
  if (wordsOf(entries) <= PAGE_WORD_BUDGET) return [{ entries, label: null, slug: null }];

  const parts = [];
  for (const group of KIND_GROUPS) {
    const members = entries.filter((e) => group.kinds.includes(e.kind)).sort(byNameLowercase);
    if (members.length === 0) continue;
    if (wordsOf(members) <= PAGE_WORD_BUDGET) {
      parts.push({ entries: members, label: group.label, slug: group.slug });
      continue;
    }
    const modules = new Map();
    for (const entry of members) {
      const { file, slug } = moduleOf(pkg, entry);
      const known = modules.get(slug);
      if (known && known.file !== file) {
        fail(`gen:api: ${known.file} and ${file} both map to the page name "${slug}" in ${pkg}`);
      }
      if (known) known.entries.push(entry);
      else modules.set(slug, { entries: [entry], file, slug });
    }
    const leaves = [...modules.values()]
      .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
      .map((m) => ({
        entries: m.entries,
        file: m.file,
        label: `${group.label} in \`${m.file.replace(/^packages\//, '')}\``,
        slug: `${group.slug}/${m.slug}`,
      }));
    parts.push({ entries: members, index: true, label: group.label, leaves, slug: group.slug });
  }
  const placed = parts.reduce(
    (n, part) => n + (part.index ? part.leaves : [part]).reduce((m, p) => m + p.entries.length, 0),
    0
  );
  if (placed !== entries.length) {
    const unknown = entries.filter((e) => !KIND_GROUPS.some((g) => g.kinds.includes(e.kind)));
    fail(`gen:api: no page group for export kind of ${unknown.map((e) => `${e.name} (${e.kind})`).join(', ')}; add it to KIND_GROUPS`);
  }
  return parts;
}

// ── Markdown emission — API pages ────────────────────────────────────────────

/** `depth` is how many directories up from the page file Astro resolves `src/layouts/`: the page
 * file's path segments below `src/pages/` (`api/view.md` is 2, `api/view/signals.md` is 3).
 * `source` is the repo-relative file the page is built from; its "Edit this page" link goes there
 * (src/layouts/MarkdownDocsLayout.astro). */
function frontmatterFor(title, description, depth, source) {
  const layoutPath = `${'../'.repeat(depth)}layouts/MarkdownDocsLayout.astro`;
  return [
    '---',
    `layout: ${layoutPath}`,
    `title: '${title}'`,
    `description: '${description}'`,
    `source: '${source}'`,
    '---',
  ].join('\n');
}

const usedPagePaths = new Set();
// One record per page written: `{ exports, kind: 'index' | 'page', outPath, route, words }`.
const pageLog = [];

/** Write one generated page under `src/pages/api/` and record its size. `fileSegments` are the
 * path segments below `api/`, without the extension. */
function emitPage({ content, entries, fileSegments, kind, route }) {
  const outPath = path.join(OUT_DIR, ...fileSegments) + '.md';
  if (usedPagePaths.has(outPath)) {
    fail(`gen:api: two API pages would be written to ${path.relative(SITE_ROOT, outPath)}`);
  }
  usedPagePaths.add(outPath);
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, content, 'utf8');
  pageLog.push({ exports: entries.length, kind, outPath, route, words: wordCount(content) });
  return outPath;
}

const readmeLink = (pkg) =>
  sourceLink(`\`packages/${pkg}/README.md\``, `packages/${pkg}/README.md`);

/** A list of a package's other entry points, for its root page. Empty for a package without any. */
function entryPointsSection(pkg) {
  const subpaths = SUBPATHS[pkg] ?? [];
  if (subpaths.length === 0) return [];
  return [
    '## Other entry points',
    '',
    ...subpaths.map(
      (s) => `- [\`${npmNameOf(pkg)}/${s.slug}\`](/api/${pkg}/${s.slug}/): ${s.summary}`
    ),
    '',
  ];
}

/** A heading linking a page, then each of its exports' names linked to its entry on that page. `part`
 * is a leaf with the `anchors` of its page. */
function pageListing(level, part, route) {
  const pageRoute = `${route}${part.slug}/`;
  return [
    `${'#'.repeat(level)} [${part.label}](${pageRoute})`,
    '',
    part.entries
      .map((e) => `[\`${e.name}\`](${pageRoute}#${part.anchors.get(e.name)})`)
      .join(', '),
    '',
  ];
}

/** The listing of a split entry point (or of one long kind): every export's name linked to its entry
 * on the page it is on. */
function indexSection(count, parts, route, level = 3) {
  const lines = [];
  for (const part of parts) {
    if (!part.index) {
      lines.push(...pageListing(level, part, route));
      continue;
    }
    lines.push(`${'#'.repeat(level)} [${part.label}](${route}${part.slug}/)`, '');
    for (const leaf of part.leaves) lines.push(...pageListing(level + 1, leaf, route));
  }
  return [
    '## Exports by page',
    '',
    `${count} exports, split by kind, and a long kind by source file, so that no page is long. Each name links to its entry.`,
    '',
    ...lines,
  ];
}

/**
 * Generate the API page, or index and pages, of one entry point: the package's `src/index.ts`
 * (`subpath` null) or one of its `SUBPATHS`. Returns `{ entries, importPath, pages, sourceRelative }` where `pages`
 * are the pages that hold entries, each `{ anchors, entries, route }`, for the `statebloom-help` index.
 * `coreNames` are the names the root entry exports, for a subpath of a `CORE_PACKAGES` package.
 */
function generateReference(pkg, subpath, { checker, program }, examples, coreNames) {
  const npmName = npmNameOf(pkg);
  const importPath = subpath ? `${npmName}/${subpath.slug}` : npmName;
  const entryRelative = subpath ? subpath.entryRelative : 'src/index.ts';
  const sourceRelative = `packages/${pkg}/${entryRelative}`;
  const entries = extractExports(program, checker, path.join(PACKAGES_DIR, pkg, entryRelative), REPO_ROOT);
  if (CORE_PACKAGES.has(pkg)) {
    for (const entry of entries) entry.level = !subpath || coreNames.has(entry.name) ? 'core' : 'advanced';
  }
  const baseSegments = subpath ? [pkg, subpath.slug] : [pkg];
  const route = `/${['api', ...baseSegments].join('/')}/`;
  const note = `> Generated by \`site/scripts/gen-api-reference.mjs\` from ${sourceLink(`\`${sourceRelative}\``, sourceRelative)} — do not edit this file directly, it is gitignored output.`;
  const description = `Published-surface reference for ${importPath}, generated from its real TypeScript declarations.`;

  const split = CORE_PACKAGES.has(pkg);
  const lead = subpath
    ? [
        subpath.summary,
        '',
        split
          ? `Import these from \`${importPath}\`. An export marked advanced is on no other page of the [\`${npmName}\` reference](/api/${pkg}/); one marked core is also on the root entry.`
          : `See the full [\`${npmName}\` reference](/api/${pkg}/) for the rest of the package. This entry point is the subset importable from \`${importPath}\` directly.`,
        '',
      ]
    : [
        `Install, usage and design notes are in the package README, ${readmeLink(pkg)}. This reference covers the exports.`,
        '',
        ...(split
          ? [
              `\`${npmName}\` is the core: the names an application needs to write components. Each entry point below it is one advanced subject, imported from its own path.`,
              '',
            ]
          : []),
        ...entryPointsSection(pkg),
      ];

  const parts = planParts(pkg, entries, examples);
  const pages = [];
  // The "Edit this page" target. A package's index and kind pages are described by its README; an
  // entry point that is a subpath, or a single page, by its entry source file; a page for one source
  // file by that file.
  const indexSource = subpath ? sourceRelative : `packages/${pkg}/README.md`;
  const frontmatter = (title, segments, source = indexSource) =>
    frontmatterFor(`${title} — API Reference`, description, segments.length + 1, source);

  if (parts.length === 1 && parts[0].slug === null) {
    const content = [
      frontmatter(importPath, baseSegments, sourceRelative),
      '',
      note,
      '',
      `# \`${importPath}\``,
      '',
      ...lead,
      renderExportsSection(`${pkg}${subpath ? `/${subpath.slug}` : ''}`, entries, examples, sourceRelative),
      '',
    ].join('\n');
    emitPage({ content, entries, fileSegments: baseSegments, kind: 'page', route });
    pages.push({ anchors: exportAnchors(content), entries, route });
    return { entries, importPath, pages, sourceRelative };
  }

  // The leaf pages are rendered first: an index links each entry by the id it has on its page.
  const leafContent = (part) => {
    const segments = [...baseSegments, ...part.slug.split('/')];
    const names = part.entries.map((e) => e.name);
    return [
      frontmatter(
        `${importPath} ${part.label.toLowerCase().replaceAll('`', '')}`,
        segments,
        part.file && part.file !== 'external' ? part.file : indexSource
      ),
      '',
      note,
      '',
      `# \`${importPath}\`: ${part.label}`,
      '',
      `${part.entries.length} exports, \`${names[0]}\` to \`${names.at(-1)}\`. See the [\`${importPath}\` index](${route}) for every export.`,
      '',
      renderExportsSection(`${pkg}/${segments.slice(1).join('/')}`, part.entries, examples, sourceRelative),
      '',
    ].join('\n');
  };
  for (const leaf of parts.flatMap((part) => (part.index ? part.leaves : [part]))) {
    leaf.content = leafContent(leaf);
    leaf.anchors = exportAnchors(leaf.content);
  }

  const indexContent = [
    frontmatter(importPath, baseSegments),
    '',
    note,
    '',
    `# \`${importPath}\``,
    '',
    ...lead,
    ...indexSection(entries.length, parts, route),
  ].join('\n');
  emitPage({ content: indexContent, entries: [], fileSegments: baseSegments, kind: 'index', route });

  const leafPage = ({ anchors, content, entries: own, slug }) => {
    const pageRoute = `${route}${slug}/`;
    emitPage({ content, entries: own, fileSegments: [...baseSegments, ...slug.split('/')], kind: 'page', route: pageRoute });
    pages.push({ anchors, entries: own, route: pageRoute });
  };
  for (const part of parts) {
    if (!part.index) {
      leafPage(part);
      continue;
    }
    // A long kind: an index of its source files, then one page per file.
    const kindRoute = `${route}${part.slug}/`;
    const kindSegments = [...baseSegments, part.slug];
    const kindContent = [
      frontmatter(`${importPath} ${part.label.toLowerCase()}`, kindSegments),
      '',
      note,
      '',
      `# \`${importPath}\`: ${part.label.toLowerCase()}`,
      '',
      `${part.entries.length} exports on ${part.leaves.length} pages, one per source file. See the [\`${importPath}\` index](${route}) for every export.`,
      '',
      ...indexSection(part.entries.length, part.leaves, route),
    ].join('\n');
    emitPage({ content: kindContent, entries: [], fileSegments: kindSegments, kind: 'index', route: kindRoute });
    part.leaves.forEach(leafPage);
  }
  return { entries, importPath, pages, sourceRelative };
}

/** The tarball-bundled export reference of a package in `TARBALL_API_MD`: every export in one file,
 * the root entry first and each name once, no Astro frontmatter (meaningless outside this site), written to the package's own directory
 * so `pnpm pack` picks it up as an ordinary file. It is a file, not a page, so it is not split. The
 * README sits beside it in the tarball. See site/README.md for why this script (not
 * `check-pack.mjs`) owns the write. */
function writePackageApiMd(pkg, references, examples) {
  const written = new Set();
  const sections = references.map(({ entries, importPath, sourceRelative }) => {
    const own = entries.filter(({ name }) => !written.has(name));
    for (const { name } of own) written.add(name);
    const section = renderExportsSection(pkg, own, examples, sourceRelative, { report: false });
    return references.length === 1 ? section : section.replace('## Public exports (generated)', `## \`${importPath}\``);
  });
  const content = [
    `# ${npmNameOf(pkg)} — API Reference`,
    '',
    `> Generated by \`site/scripts/gen-api-reference.mjs\` from the package's real TypeScript declarations — ` +
      `do not edit this file directly, it is generated (gitignored) output. Regenerate via ` +
      `\`cd site && npm install && npm run gen:api\`. Install, usage and design notes are in this ` +
      `package's \`README.md\`. The rendered version, split into pages, is at ${SITE_URL}/api/${pkg}/.`,
    '',
    ...sections,
  ].join('\n');

  const outPath = path.join(PACKAGES_DIR, pkg, 'API.md');
  writeFileSync(outPath, content, 'utf8');
  return outPath;
}

// ── Export index for `statebloom-help` ────────────────────────────────────────

const HELP_INDEX_OUT = path.join(PACKAGES_DIR, 'view', 'help-exports.json');

/** The first paragraph of a doc comment, `{@link X}` reduced to `X`, cut at 280 characters on a word
 * boundary: enough for a terminal answer, with the full text one link away. */
function helpSummary(docComment) {
  const paragraph = (docComment ?? '')
    .split(/\n\s*\n/)[0]
    .replace(/\{@link\s+([^\s}]+)[^}]*\}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (paragraph.length <= 280) return paragraph;
  return `${paragraph.slice(0, 280).replace(/\s+\S*$/, '')}…`;
}

/** One record per exported name per package: `pages` is `[{ anchors, entries, importPath, route }]`, the
 * package entry point first, so a symbol also reachable from a subpath keeps its root import path.
 * The doc link targets the entry's own heading on its page (`anchors`, by export name). */
function writeHelpIndex(pages) {
  const seen = new Set();
  const records = [];
  for (const { anchors, entries, importPath, route, pkg } of pages) {
    for (const entry of entries) {
      const key = `${pkg}\0${entry.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const summary = helpSummary(entry.docComment);
      records.push({
        docs: `${SITE_URL}${route}#${anchors.get(entry.name)}`,
        importPath,
        kind: entry.kind,
        level: entry.level,
        name: entry.name,
        signature: entry.signatureLines.join('\n'),
        summary,
      });
    }
  }
  writeFileSync(HELP_INDEX_OUT, `${JSON.stringify({ exports: records })}\n`, 'utf8');
  return records.length;
}

// ── Tutorial page ────────────────────────────────────────────────────────────

/** The doc's own top-level `# ` heading, used verbatim (backticks stripped, since YAML/HTML do not
 * render markdown emphasis) as this page's frontmatter `title`, so the title cannot drift from the
 * doc either. */
function extractTitle(markdown) {
  const match = markdown.match(/^#\s+(.+)$/m);
  if (!match) fail(`Tutorial doc has no top-level "# " heading to derive a title from`);
  return match[1].replace(/`/g, '').trim();
}

function frontmatterForTutorial(title) {
  // `source`: the page's "Edit this page" link goes to the guide (src/layouts/MarkdownDocsLayout.astro).
  const safeTitle = title.replace(/'/g, "''");
  return [
    '---',
    'layout: ../layouts/MarkdownDocsLayout.astro',
    `title: '${safeTitle}'`,
    `description: 'One component taken from defineView() to a hosted controller to an ejected, hand-written element, and what each stage costs.'`,
    `source: '${TUTORIAL_SRC_REPO_RELATIVE}'`,
    '---',
  ].join('\n');
}

function generateTutorialPage() {
  const srcPath = path.join(REPO_ROOT, TUTORIAL_SRC_REPO_RELATIVE);
  if (!existsSync(srcPath)) fail(`Tutorial source not found: ${srcPath}`);
  const raw = readFileSync(srcPath, 'utf8');
  const rewritten = rewriteRelativeLinks(raw, 'guides');
  const title = extractTitle(raw);

  const content = [
    frontmatterForTutorial(title),
    '',
    `> Generated by \`site/scripts/gen-api-reference.mjs\` from ${sourceLink(`\`${TUTORIAL_SRC_REPO_RELATIVE}\``, TUTORIAL_SRC_REPO_RELATIVE)} — do not edit this file directly, it is gitignored output.`,
    '',
    rewritten.trimEnd(),
    '',
  ].join('\n');

  writeFileSync(TUTORIAL_OUT, content, 'utf8');
  return { outPath: TUTORIAL_OUT, title };
}

// ── Main ──────────────────────────────────────────────────────────────────

const examples = collectExamples(REPO_ROOT, fail);

// src/pages/api/ is this script's output alone (gitignored): clear it so a page for a package that
// was renamed or dropped from PACKAGES never ships from a stale earlier run.
rmSync(OUT_DIR, { force: true, recursive: true });

// A subpath page and a kind page share the entry point's directory: their names must differ.
for (const [pkg, subpaths] of Object.entries(SUBPATHS)) {
  for (const { slug } of subpaths) {
    if (KIND_GROUPS.some((g) => g.slug === slug)) {
      fail(`gen:api: the ${pkg} subpath "${slug}" has the name of a page kind; rename one`);
    }
  }
}

const helpPages = [];
const apiMdFiles = [];
for (const pkg of PACKAGES) {
  const loaded = loadPackageProgram(path.join(PACKAGES_DIR, pkg));
  const references = [generateReference(pkg, null, loaded, examples)];
  const coreNames = new Set(references[0].entries.map((entry) => entry.name));
  for (const subpath of SUBPATHS[pkg] ?? []) {
    references.push(generateReference(pkg, subpath, loaded, examples, coreNames));
  }
  if (TARBALL_API_MD.has(pkg)) apiMdFiles.push(writePackageApiMd(pkg, references, examples));
  // The package entry point first, so a symbol also reachable from a subpath keeps its root import path.
  for (const { importPath, pages } of references) {
    for (const page of pages) {
      helpPages.push({ ...page, importPath, pkg });
    }
  }
}

console.log(`OK Generated ${pageLog.length} API reference pages (src/pages/api/):`);
for (const { exports, kind, outPath, words } of pageLog) {
  const what = kind === 'index' ? 'index' : `${exports} exports`;
  console.log(`   ${path.relative(SITE_ROOT, outPath)}  (${what}, ${words} words)`);
}
console.log('OK Generated tarball-bundled export references:');
for (const apiMdPath of apiMdFiles) console.log(`   ${path.relative(REPO_ROOT, apiMdPath)}`);

const helpCount = writeHelpIndex(helpPages);
console.log('OK Generated statebloom-help export index:');
console.log(`   ${path.relative(REPO_ROOT, HELP_INDEX_OUT)}  (${helpCount} exports)`);

const tutorial = generateTutorialPage();
console.log('OK Generated tutorial page:');
console.log(`   ${path.relative(SITE_ROOT, tutorial.outPath)}  ("${tutorial.title}")`);

const longPages = pageLog.filter(({ words }) => words > MAX_PAGE_WORDS);

// Enforce the documentation-coverage / broken-link / page-length policy stated in this file's header
// and in CONTRIBUTING.md. Reported together (not one at a time) so a contributor sees the
// full scope of what needs fixing in one run.
if (missingDocs.length > 0 || brokenLinks.length > 0 || longPages.length > 0) {
  console.error('');
  if (longPages.length > 0) {
    console.error(`FAIL ${longPages.length} API page(s) are over ${MAX_PAGE_WORDS} words:`);
    for (const p of longPages) {
      console.error(`   - ${path.relative(SITE_ROOT, p.outPath)}: ${p.words} words`);
    }
  }
  if (missingDocs.length > 0) {
    console.error(`FAIL ${missingDocs.length} exported symbol(s) have no doc comment (declaration JSDoc, barrel comment, or AC4 module-header entry):`);
    for (const m of missingDocs) console.error(`   - [${m.file}] ${m.key}`);
  }
  if (brokenLinks.length > 0) {
    console.error(`FAIL ${brokenLinks.length} relative link(s) resolve to neither an in-site route nor a real repo path:`);
    for (const b of brokenLinks) console.error(`   - "${b.text}" -> ${b.resolved} (from ${b.sourceContext})`);
  }
  fail(
    'gen:api failed its documentation-coverage / broken-link / page-length policy. A page ' +
      'over the limit is one source file whose exports are too long for a page: split the file. ' +
      'Add a doc comment to ' +
      'each symbol above (or, for a genuinely pre-existing gap outside this change, add it to ' +
      'KNOWN_UNDOCUMENTED_EXPORTS in gen-api-reference.mjs with a reason), and fix each broken link at ' +
      'its source file.'
  );
}
