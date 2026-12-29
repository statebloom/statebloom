#!/usr/bin/env node
// Real-browser check of the component gallery (examples/gallery): it builds the gallery, serves its
// `dist/` from a local server and, in headless Chromium, for each theme proves that
//   - `?theme=<id>` reached <html data-theme> and changed the page's colours (`--sb-app-bg` and
//     `color-scheme` on <html>; every theme but `system` and `light` must differ from `light`),
//   - the rendered sections are exactly the files in examples/gallery/src/sections/, and none
//     shows the shell's "failed to render" state or an empty demo,
//   - the page has no page error, no console error, no failed request and no request to another
//     origin,
//   - axe-core finds no WCAG 2.0, 2.1 or 2.2 A/AA violation on the page, and again with each
//     overlay open that a `data-gallery-open` trigger opens, scanning the trigger's section and the
//     elements the overlay added: the trigger is operated, a new overlay must appear, and Escape
//     must close it. A trigger that opens nothing fails. The attribute's value says how to operate
//     the trigger: empty for a click, `focus` to focus it (a tooltip), `contextmenu` for a
//     right-click (a context menu), `ArrowDown` to focus it and press that key (a combobox). A
//     trigger inside an overlay (a submenu's item, a select in a dialog) is operated with that overlay
//     open, and closing what it opens must leave the outer one open. For an overlay that Escape does not close (a toast), the
//     trigger's `data-gallery-close` names a button inside the overlay by its accessible name; the
//     check clicks that button instead of pressing Escape, and the overlay must close,
//   - the marks axe has no rule for have 3:1 contrast against the colour next to them (WCAG 1.4.11):
//     the highlight of the active row in a menu, list or command palette, the edge of a text field,
//     and a separator's line at rest and under the pointer, on the page and in each open overlay.
//     scripts/lib/gallery-contrast.mjs lists the marks and measures their computed colours.
// The light theme runs twice, the second time at 320 by 256 CSS px (a 1280 by 1024 screen at 400%
// zoom, WCAG 1.4.10), where it also proves that the page does not scroll horizontally, that no demo is
// wider than its frame (which scrolls, so it would hide that from the page) and that each open overlay
// lies inside the viewport with nothing in it that scrolls sideways.
//
// Once per run (when the light theme is checked) it runs these checks, each on a fresh page:
//   - forced-colors-focus: with forced colors emulated (`forcedColors: 'active'`, what Windows
//     High Contrast turns on) it presses Tab from the top of the page to the end, then opens each
//     `data-gallery-open` trigger from the keyboard and presses Tab while focus stays in the
//     overlay. Every focused control must draw a computed focus outline (`outline-style` other
//     than `none`, `outline-width` above 0). Forced colors remove `box-shadow`, so a `ring-*`
//     focus ring alone does not count (WCAG 2.4.7).
//   - forced-colors-state: in the same mode, each state shown on the page and in each open overlay
//     (checked, selected, highlighted, current, invalid, the filled part of a slider or progress
//     bar) must be visible: screenshots of the element with and without the state's styling must
//     differ. scripts/lib/gallery-states.mjs lists the states, and an element in a state it does not
//     cover fails. Chromium and Firefox only: Playwright's WebKit keeps author colours.
//   - forced-colors-shape: on the same pages, a control that has a visible fill or border in the
//     theme's own colours still has a shape in forced colors, and so do the edge of a field and of
//     each popup, arrows, separator lines and every icon, at 3:1 against what is around them.
//     FORCED_MARKS in scripts/lib/gallery-contrast.mjs lists them. Chromium and Firefox only;
//     Chromium also measures a dark system palette, which Firefox does not emulate.
//   - reduced-motion: with `prefers-reduced-motion: reduce`, every transition, CSS animation and Web
//     Animation that starts while the page loads, while each overlay opens, changes and closes, and
//     while each control is operated is recorded. Only a short fade and the turning ring of
//     something that is loading may run; scripts/lib/gallery-motion.mjs has the rule. See
//     `checkReducedMotion`.
//   - target-size: every visible, enabled interactive element on the page and in each open
//     overlay must measure at least 24 by 24 CSS px, or have a `<label>` that does (WCAG 2.5.8),
//     at the default density and at `data-density="compact"`.
//   - touch-target: with a coarse pointer each of them is 44 CSS px high, or has a `<label>` that
//     is, or a 44px circle on its centre meets no other target; and at 320 CSS px nothing is wider
//     than the screen. This is the library's own rule. WCAG asks for 44 by 44 at AAA (2.5.5).
//   - text-spacing: WCAG 1.4.12's line, letter, word and paragraph spacing is applied over the
//     page's styles, at both densities; no text may be cut off by an `overflow: hidden` or `clip`
//     box, or overlap another element's text, where it was not at the default density before the
//     override. A virtual list or table cell may
//     end its line in an ellipsis; see `textLayout`.
//   - text-size: the root font size is doubled, as a browser's font size setting does it, on the
//     page and in each open overlay; no text may be cut off or overlap another element's text where
//     it did not at the usual size, the computed size of each run of text must double, and an
//     overlay must stay inside the viewport. It first proves on a page of its own that it finds a
//     size in pixels, a grid row height in pixels and an overlay that is cut. A browser's text-only
//     zoom is not run.
//   - keyboard: `tabWalk` from `@statebloom/testing` presses Tab from the top of the page to the
//     end (no stop without a visible focus indicator, outside the viewport or second inside one
//     composite widget; no focus on <body> before the end; no trap). Each `data-gallery-open`
//     trigger is then opened with its pattern's key (Enter, ArrowDown for a combobox, Shift+F10
//     for a context menu, Tab for a tooltip): focus must land in the overlay (or stay on the
//     trigger for one that takes no focus), Tab must cycle inside a modal one
//     (`expectFocusContained`), Escape must return focus to the trigger, and a non-modal one must
//     close once Tab moves focus out of it. A control with `aria-haspopup` and no
//     `data-gallery-open` fails. See `checkKeyboard`.
//   - rtl: at `?theme=light&dir=rtl` it measures geometry (`getBoundingClientRect`): the reflow
//     measurements above at 320 CSS px; the skip link on screen when focused; every switch thumb inside its
//     track with "on" left of "off", and the reverse inside a `dir="ltr"` island; the toast stack
//     at the inline end (the left); directional icons mirrored. See `checkRtl`.
// The two Tab walks import the helpers from packages/testing/dist, which the build step builds.
//
// scripts/gallery-axe-exceptions.json lists violations that are accepted for now, as
// `{ rule, section, themes?, target?, reason }`. A match is reported as excepted and does not
// fail. In a full run (all themes, all sections) an entry that matched nothing fails the check, so
// the list cannot go stale. `section` is a section id, or `(page)` for the frame around the demos.
// `target` is a substring of the axe selector.
//
// scripts/gallery-check-exceptions.json does the same for the checks above, as
// `{ check, section, target?, issue | wcag, when?, reason }`. `target` is a substring of the
// problem's element label (`tag#id[role=…] "name"`). A `touch-target` entry has neither `issue` nor
// `wcag`: it is an exception from the library's own rule, and its reason says why. An entry names either `issue`, the open issue
// that owns the failure (the entry goes stale, and so fails, once that fix lands), or, for
// target-size only, `wcag`, the SC 2.5.8 exception that applies: `spacing` (verified: it covers only
// a target whose 24 CSS px circle meets no other target), `inline`, `user-agent`, `essential` or
// `equivalent`. `when: "macos-default-tab"` limits an entry to WebKit on macOS with keyboard
// navigation off (below). These entries are judged stale on a run that includes the light theme
// and every section, in every engine for an entry without `when`, or in that mode for one with it.
// The exceptions list currently has no `macos-default-tab` entries.
//
// Every check above runs once per engine, in Chromium, Firefox and WebKit by default. Playwright's
// WebKit is the GTK/WPE port on Linux and the Cocoa port, the one Safari uses, on macOS; the two
// differ (macOS WebKit does not focus a clicked button or link, for one), so CI runs WebKit on both.
// On macOS, WebKit's Tab also follows the system's "Keyboard navigation" setting
// (`defaults read -g AppleKeyboardUIMode`, 2 or 3 when on). With it off, the macOS default, Tab
// reaches only text fields and lists and Option+Tab reaches every control, so the keyboard check
// reaches a tooltip's trigger with Option+Tab and the `macos-default-tab` exceptions apply. CI runs
// the macOS WebKit checks once with the setting on and once with it off.
//
// Usage: pnpm check:gallery [--browser <name>[,<name>...]] [--theme <id>[,<id>...]]
//                           [--section <id>[,<id>...]] [--skip-build] [--report <file>]
//   --browser     engines to check in: chromium, firefox, webkit; default all three
//   --theme       themes to check; default all eight
//   --section     sections to check and to scope axe to; default all
//   --skip-build  serve the existing examples/gallery/dist without rebuilding it
//   --report      write what the run covered and each exception's match count to this JSON file;
//                 scripts/check-gallery-stale.mjs merges the files of per-engine runs and judges
//                 the exception lists for all of them (scripts/lib/gallery-stale.mjs)
// To check one section quickly: pnpm check:gallery --browser chromium --section <id> --theme light
// Exit code: 0 pass, 1 check failures, 2 usage or setup error (for example an engine is not
// installed: `pnpm exec playwright install chromium firefox webkit`).
//
// Runs in CI (`.github/workflows/ci.yml`): job `gallery`, one runner per engine on Linux, with
// `--report`; job `gallery-exceptions` then judges the three reports together. Jobs
// `macos-webkit-keyboard-on` and `macos-webkit-keyboard-off` run `--browser webkit` on macOS.
// Nothing is written to disk but the `--report` file.
// The server and browser closed on every exit path (pass, fail, interrupt) are the exact handles
// this script started, never a `pkill` pattern match.
import AxeBuilder from '@axe-core/playwright';
import { chromium, firefox, webkit } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { constants as osConstants } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseCliArgsOrExit } from './lib/cli-args.mjs';
import {
  contrastProblems,
  forcedMarkContrasts,
  installContrast,
  markContrasts,
} from './lib/gallery-contrast.mjs';
import { recorderWorks, recordMotion, takeMotion } from './lib/gallery-motion.mjs';
import { staleFailures } from './lib/gallery-stale.mjs';
import { prepareStates, replacesColours, stateProblems } from './lib/gallery-states.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const GALLERY_DIR = join(repoRoot, 'examples/gallery');
const DIST_DIR = join(GALLERY_DIR, 'dist');
const SECTIONS_DIR = join(GALLERY_DIR, 'src/sections');
const EXCEPTIONS_FILE = join(repoRoot, 'scripts/gallery-axe-exceptions.json');
const CHECK_EXCEPTIONS_FILE = join(repoRoot, 'scripts/gallery-check-exceptions.json');
/** The checks besides axe, by the name scripts/gallery-check-exceptions.json uses. */
const CHECKS = [
  'forced-colors-focus',
  'forced-colors-state',
  'forced-colors-shape',
  'reduced-motion',
  'target-size',
  'touch-target',
  'text-spacing',
  'text-size',
  'keyboard',
  'rtl',
];
/**
 * SC 2.5.8's exceptions a target-size entry may name instead of an issue. `spacing` is verified:
 * the entry covers only an undersized target whose 24 CSS px circle meets no other target.
 */
const TARGET_SIZE_WCAG_EXCEPTIONS = ['spacing', 'inline', 'user-agent', 'essential', 'equivalent'];
/** The minimum target size, in CSS px (WCAG 2.2 SC 2.5.8). */
const MIN_TARGET = 24;
/** The height of a target with a coarse pointer, in CSS px: `--sb-target-min` in tokens.css. */
const TOUCH_TARGET = 44;
/** WCAG 1.4.12's text-spacing values, applied over the page's own styles. */
const TEXT_SPACING_CSS = `*, *::before, *::after {
  line-height: 1.5 !important;
  letter-spacing: 0.12em !important;
  word-spacing: 0.16em !important;
}
p { margin-bottom: 2em !important; }`;
/** The root font size doubled, which is what a browser's font size setting does. */
const TEXT_SIZE_CSS = 'html { font-size: 200% !important; }';
/**
 * What the text-size check has to find before its silence about the gallery counts: a run with a size
 * in pixels, a grid whose row height is in pixels (the markup and inline styles that `rowHeight: 36`
 * gives the grid of @statebloom/view, with the gallery's line height), and an overlay that is wider
 * than the screen at the doubled size.
 */
const TEXT_SIZE_FIXTURE = `<!doctype html><html lang="en"><body>
<section data-testid="gallery.section.fixture" id="fixture"><div class="gallery-demo">
<p style="font-size: 14px">Fixed size</p>
<div role="grid" data-vlist style="line-height: 1.5"><div role="row" style="display: grid; height: 36px; overflow: clip">
<div role="gridcell" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">Row of 36px</div>
</div></div>
<button type="button" data-gallery-open popovertarget="cut">Open</button>
<div popover id="cut" role="dialog" style="inset: 0 auto auto 0; margin: 0; width: 50rem">Cut</div>
</div></section></body></html>`;

const THEMES = [
  'system',
  'light',
  'dark',
  'high-contrast',
  'dark-high-contrast',
  'latte',
  'frappe',
  'macchiato',
  'mocha',
];
/** Themes whose `color-scheme` is `dark`. `system` runs under an emulated light OS preference. */
const DARK_THEMES = new Set(['dark', 'dark-high-contrast', 'frappe', 'macchiato', 'mocha']);
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PAGE_SECTION = '(page)';
/** A 1280 by 1024 screen zoomed to 400% (WCAG 1.4.10), in CSS px: narrow, and short for an overlay. */
const REFLOW_VIEWPORT = { width: 320, height: 256 };
const SECTION_SELECTOR = 'section[data-testid^="gallery.section."]';
const TESTING_DIST = join(repoRoot, 'packages/testing/dist/index.js');
/** Upper bound on Tab presses in one walk; the gallery has a few hundred stops. */
const MAX_TAB_STOPS = 1000;
/** Upper bound on Tab presses inside one open overlay. */
const MAX_LAYER_STOPS = 50;
/** What the target-size check measures: everything a pointer can operate. */
const TARGET_SELECTOR = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
  ...[
    'button',
    'link',
    'checkbox',
    'radio',
    'switch',
    'tab',
    'slider',
    'option',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'combobox',
    'gridcell',
    'treeitem',
  ].map((role) => `[role="${role}"]`),
].join(', ');

/** Opens a combobox's list from the keyboard. */
async function openWithArrowDown(trigger, page) {
  await trigger.focus({ timeout: 5000 });
  await page.keyboard.press('ArrowDown');
}

/**
 * Focuses `trigger`; an item of an open menu is reached with Arrow Down from the item that has focus,
 * since the menu acts on the item its own keys moved to.
 */
async function reachWithKeys(trigger, page) {
  const inMenu = await trigger.evaluate((el) => el.matches('[role="menu"] [role="menuitem"]'));
  if (!inMenu) {
    await trigger.focus({ timeout: 5000 });
    return;
  }
  // oxlint-disable-next-line no-undef -- runs inside the page
  const focused = () => trigger.evaluate((el) => el === document.activeElement);
  for (let press = 0; press < MAX_LAYER_STOPS && !(await focused()); press += 1) {
    await page.keyboard.press('ArrowDown');
  }
}

/** How a trigger is operated, by its `data-gallery-open` value. */
const OPEN_ACTIONS = new Map([
  ['', (trigger) => trigger.click({ timeout: 5000 })],
  ['focus', (trigger) => trigger.focus({ timeout: 5000 })],
  ['contextmenu', (trigger) => trigger.click({ button: 'right', timeout: 5000 })],
  ['ArrowDown', openWithArrowDown],
]);

/**
 * The same, from the keyboard: focus the trigger, then press the key its pattern opens with. A
 * tooltip opens on focus.
 */
const KEY_OPEN_ACTIONS = new Map([
  [
    '',
    async (trigger, page) => {
      await reachWithKeys(trigger, page);
      await page.keyboard.press('Enter');
    },
  ],
  ['focus', (trigger) => trigger.focus({ timeout: 5000 })],
  [
    'contextmenu',
    async (trigger, page) => {
      await trigger.focus({ timeout: 5000 });
      await page.keyboard.press('Shift+F10');
    },
  ],
  ['ArrowDown', openWithArrowDown],
]);

/** What an opened overlay looks like: dialogs, menus, listboxes, tooltips, popovers, toasts. */
const OVERLAY_SELECTOR = [
  'dialog[open]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[role="tooltip"]',
  '[role="status"]',
  '[role="alert"]',
  '[popover]:popover-open',
].join(',');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

/** The engines the checks run in, by the name `--browser` takes. */
const ENGINES = { chromium, firefox, webkit };
/** The run conditions a check exception's `when` may name. */
const CONDITIONS = ['macos-default-tab'];

/**
 * `macos-default-tab` when `engine` is WebKit on macOS with the system's keyboard navigation off
 * (`AppleKeyboardUIMode` unset, or without its full-keyboard-access bit 2), else null.
 */
function runCondition(engine) {
  if (engine !== 'webkit' || process.platform !== 'darwin') return null;
  const read = spawnSync('defaults', ['read', '-g', 'AppleKeyboardUIMode'], { encoding: 'utf8' });
  const mode = read.status === 0 ? Number.parseInt(read.stdout.trim(), 10) : 0;
  return (mode & 2) === 0 ? 'macos-default-tab' : null;
}

const USAGE = `Usage: pnpm check:gallery [--browser <name>[,<name>...]] [--theme <id>[,<id>...]] [--section <id>[,<id>...]] [--skip-build] [--report <file>]
  browsers: ${Object.keys(ENGINES).join(', ')}
  themes: ${THEMES.join(', ')}`;

class SetupError extends Error {}

function splitList(value) {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function sectionFileIds() {
  return readdirSync(SECTIONS_DIR)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => name.slice(0, -'.ts'.length))
    .toSorted();
}

/** @returns {Promise<import('node:http').Server>} */
function startStaticServer(root) {
  const server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
      const file = normalize(
        join(root, pathname.endsWith('/') ? `${pathname}index.html` : pathname)
      );
      if (file !== root && !file.startsWith(root + sep)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function stopStaticServer(server) {
  return /** @type {Promise<void>} */ (
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    })
  );
}

/** In-page helpers, serialized by Playwright; `document` and `getComputedStyle` are browser globals. */
/* oxlint-disable no-undef -- these callbacks run inside the page */
const inPage = {
  theme: () => {
    const style = getComputedStyle(document.documentElement);
    return {
      dataTheme: document.documentElement.dataset.theme,
      appBg: style.getPropertyValue('--sb-app-bg').trim(),
      colorScheme: style.colorScheme,
      pageBg: getComputedStyle(document.documentElement).backgroundColor,
    };
  },
  sections: () =>
    [...document.querySelectorAll('section[data-testid^="gallery.section."]')].map((section) => {
      const demo = section.querySelector('.gallery-demo');
      return {
        id: section.id,
        failed: section.querySelector('.gallery-error') !== null,
        empty: !demo || demo.children.length === 0,
      };
    }),
  /** Visible overlay-like elements, remembered so a later call can tell which is new. */
  rememberOverlays: (selector) => {
    window.__galleryBefore = new Set(
      [...document.querySelectorAll(selector)].filter((el) => el.checkVisibility())
    );
  },
  /** The first visible overlay-like element that was not there before; kept in `__galleryOverlay`
   * for the close step. */
  findNewOverlay: (selector) => {
    const found = [...document.querySelectorAll(selector)].find(
      (el) => el.checkVisibility() && !window.__galleryBefore.has(el)
    );
    window.__galleryOverlay = found ?? null;
    return found !== undefined;
  },
  /** Whether the open overlay is a menu or a list, where an arrow key moves a highlight. */
  arrowsMove: () => window.__galleryOverlay.matches('[role="menu"], [role="listbox"]'),
  overlayGone: () => {
    const el = window.__galleryOverlay;
    return !el || !el.isConnected || !el.checkVisibility();
  },
  /**
   * CSS selectors for what the overlay added, wherever it sits in the document (inside its section,
   * appended to <body>, in the top layer): `primary` selects `__galleryOverlay`, and `added` every
   * visible overlay-like element that was not there before (outermost only), `__galleryOverlay`
   * included.
   */
  overlaySelectors: (selector) => {
    const path = (el) => {
      const parts = [];
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (node.id) {
          parts.unshift(`#${CSS.escape(node.id)}`);
          break;
        }
        const siblings = node.parentElement ? [...node.parentElement.children] : [node];
        parts.unshift(`${node.localName}:nth-child(${siblings.indexOf(node) + 1})`);
      }
      return parts.join(' > ');
    };
    const primary = window.__galleryOverlay;
    const fresh = [...document.querySelectorAll(selector)].filter(
      (el) => el.checkVisibility() && !window.__galleryBefore.has(el)
    );
    const added = [...new Set([primary, ...fresh])];
    const outermost = added.filter((el) => !added.some((o) => o !== el && o.contains(el)));
    window.__galleryAdded = outermost;
    return { primary: path(primary), added: outermost.map(path) };
  },
  /**
   * The visible `data-gallery-open` triggers inside the open overlay: their names. They count as
   * seen, for `unseenTriggers`.
   */
  nestedTriggers: () => {
    window.__gallerySeen ??= new WeakSet();
    return window.__galleryNested().map((el) => {
      window.__gallerySeen.add(el);
      return (el.getAttribute('aria-label') ?? el.textContent).trim().slice(0, 40);
    });
  },
  /** Trigger `index` of `nestedTriggers`; the overlay it sits in becomes `__galleryParent`. */
  enterNested: (index) => {
    window.__galleryParent = window.__galleryOverlay;
    return window.__galleryNested()[index];
  },
  parentOpen: () => window.__galleryParent.isConnected && window.__galleryParent.checkVisibility(),
  /** Makes the overlay a nested one was opened from the open overlay again. */
  leaveNested: () => {
    window.__galleryOverlay = window.__galleryParent;
  },
  /** Whether a modal dialog, if one is open, and an opened menu have been given the focus. */
  focusPlaced: () => {
    const overlay = window.__galleryOverlay;
    if (overlay?.getAttribute('role') === 'menu' && !overlay.contains(document.activeElement)) {
      return false;
    }
    return (
      document.querySelector('dialog:modal') === null || document.activeElement !== document.body
    );
  },
  /** Hidden `data-gallery-open` triggers of `sections` that no opened overlay showed. */
  unseenTriggers: (sections) =>
    sections.flatMap((id) =>
      [
        .../** @type {HTMLElement} */ (document.getElementById(id)).querySelectorAll(
          '[data-gallery-open]'
        ),
      ]
        .filter((el) => !el.checkVisibility() && !window.__gallerySeen?.has(el))
        .map((el) => `${id}: "${el.textContent.trim().slice(0, 40)}"`)
    ),
  /**
   * Visible, enabled controls inside `roots` (selectors) that say they open a popup and carry no
   * `data-gallery-open`, so no check would open it. A command palette's field is left out: its rows
   * are always shown.
   */
  unmarkedTriggers: (roots) =>
    roots.flatMap((css) =>
      [...(document.querySelector(css)?.querySelectorAll('[aria-haspopup]') ?? [])]
        .filter(
          (el) =>
            !el.matches('[aria-haspopup="false"], [data-gallery-open], :disabled, sb-command *') &&
            el.getAttribute('aria-disabled') !== 'true' &&
            el.checkVisibility()
        )
        .map((el) => window.__galleryDescribe(el).label)
    ),
  /** The section a violating element sits in, from its axe selector (outermost frame first). */
  sectionOf: (selector) => {
    const el = document.querySelector(selector);
    const section = el?.closest('section[data-testid^="gallery.section."]');
    return section ? section.id : null;
  },
  /**
   * What is wider than the screen: the document, each demo of `sections` (its frame scrolls, so the
   * document does not widen with it) and, with an overlay open (`overlay`), everything it added,
   * which must also lie inside the viewport. A box inside them that scrolls sideways itself, such as
   * a grid, is a finding only in an overlay. Returns `{ section, target, message }` for each.
   */
  overflow: ({ sections, overlay }) => {
    const root = document.documentElement;
    const { clientWidth, clientHeight } = root;
    const found = [];
    const sticksOut = (box) => {
      const { left, right } = box.getBoundingClientRect();
      const inner = left + box.clientLeft;
      const wide = [...box.querySelectorAll('*')].filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && (rect.right > right + 0.5 || rect.left < inner - 0.5);
      });
      const first = wide.find((el) => !wide.some((other) => other !== el && other.contains(el)));
      return first ? `, because of ${window.__galleryDescribe(first).label}` : '';
    };
    const wider = (box) => box.scrollWidth > box.clientWidth;
    if (wider(root)) {
      found.push({
        section: null,
        target: 'document',
        message: `the document scrolls horizontally (${root.scrollWidth} > ${clientWidth})`,
      });
    }
    for (const id of overlay ? [] : sections) {
      const demo = document.querySelector(`section[id="${id}"] .gallery-demo`);
      if (!demo || !wider(demo)) continue;
      found.push({
        section: id,
        target: 'demo',
        message: `the demo is wider than its frame (${demo.scrollWidth} > ${demo.clientWidth})${sticksOut(demo)}`,
      });
    }
    for (const box of overlay ? window.__galleryAdded : []) {
      const { label } = window.__galleryDescribe(box);
      const { left, top, right, bottom } = box.getBoundingClientRect();
      if (left < -0.5 || top < -0.5 || right > clientWidth + 0.5 || bottom > clientHeight + 0.5) {
        const edges = [left, top, right, bottom].map((edge) => Math.round(edge)).join(', ');
        found.push({
          section: null,
          target: label,
          offScreen: true,
          message: `${label} is partly off screen (left, top, right, bottom ${edges} in ${clientWidth}x${clientHeight})`,
        });
      }
      for (const el of [box, ...box.querySelectorAll('*')]) {
        const { overflowX } = getComputedStyle(el);
        if (!wider(el) || (overflowX !== 'auto' && overflowX !== 'scroll')) continue;
        found.push({
          section: null,
          target: label,
          message: `${window.__galleryDescribe(el).label} scrolls sideways (${el.scrollWidth} > ${el.clientWidth})${sticksOut(el)}`,
        });
      }
    }
    return found;
  },
  /**
   * Every visible `sb-switch` control in a gallery section: whether its thumb lies inside its
   * track, and how far the thumb's centre is right of the track's (negative: left of it).
   */
  switchThumbs: () =>
    [...document.querySelectorAll('section[data-testid^="gallery.section."] sb-switch button')]
      .filter((track) => track.checkVisibility())
      .map((track) => {
        const outer = track.getBoundingClientRect();
        const thumb = /** @type {Element} */ (track.firstElementChild).getBoundingClientRect();
        const { section, label } = window.__galleryDescribe(track);
        return {
          section,
          label,
          on: track.getAttribute('aria-checked') === 'true',
          inside:
            thumb.left >= outer.left - 0.5 &&
            thumb.right <= outer.right + 0.5 &&
            thumb.top >= outer.top - 0.5 &&
            thumb.bottom <= outer.bottom + 0.5,
          offset: thumb.left + thumb.width / 2 - (outer.left + outer.width / 2),
        };
      }),
  /**
   * Every visible directional icon. `mirrored` is true when each shape that sits off the viewBox's
   * vertical centre line is drawn on the other side of the icon's box.
   */
  directionalIcons: () =>
    [...document.querySelectorAll('svg[data-icon-directional]')]
      .filter((icon) => icon.checkVisibility())
      .map((icon) => {
        const box = icon.getBoundingClientRect();
        const view = /** @type {any} */ (icon).viewBox.baseVal;
        const sides = [...icon.querySelectorAll('g > *')].flatMap((shape) => {
          const drawn = /** @type {any} */ (shape).getBBox();
          const authored = drawn.x + drawn.width / 2 - (view.x + view.width / 2);
          if (Math.abs(authored) < 0.5) return [];
          const rect = shape.getBoundingClientRect();
          return [authored * (rect.left + rect.width / 2 - (box.left + box.width / 2))];
        });
        const { section, label } = window.__galleryDescribe(icon.closest('button, a') ?? icon);
        return { section, label, mirrored: sides.length > 0 && sides.every((side) => side < 0) };
      }),
  /** The toast stack's gaps to the viewport's left and right edges, or null with no toast shown. */
  toastStack: () => {
    const stack = document.querySelector('sb-toaster [role="region"]');
    if (!stack?.querySelector('[data-testid="toast"]')) return null;
    const rect = stack.getBoundingClientRect();
    return { left: rect.left, right: document.documentElement.clientWidth - rect.right };
  },
  /** The rectangle of the focused element and the viewport's size. */
  focusedRect: () => {
    const { left, top, right, bottom } = /** @type {Element} */ (
      document.activeElement
    ).getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    return { left, top, right, bottom, clientWidth, clientHeight };
  },
  /**
   * Installs `window.__galleryDescribe(el)`, which returns `{ section, label, path }`: the id of
   * the gallery section around `el` (null outside one), a readable label (`tag#id[role=…] "name"`)
   * and a CSS path that selects `el` (from the nearest ancestor with an id).
   */
  installDescribe: () => {
    window.__galleryNested = () =>
      window.__galleryAdded.flatMap((root) =>
        [...root.querySelectorAll('[data-gallery-open]')].filter((el) => el.checkVisibility())
      );
    const path = (el) => {
      const parts = [];
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (node.id) {
          parts.unshift(`#${CSS.escape(node.id)}`);
          break;
        }
        const siblings = node.parentElement ? [...node.parentElement.children] : [node];
        parts.unshift(`${node.localName}:nth-child(${siblings.indexOf(node) + 1})`);
      }
      return parts.join(' > ');
    };
    window.__galleryDescribe = (el) => {
      const role = el.getAttribute('role');
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '')
        .trim()
        .replaceAll(/\s+/g, ' ');
      return {
        section: el.closest('section[data-testid^="gallery.section."]')?.id ?? null,
        label: `${el.localName}${el.id ? `#${el.id}` : ''}${role ? `[role=${role}]` : ''} "${name.slice(0, 40)}"`,
        path: path(el),
      };
    };
  },
  /**
   * Every visible, enabled element matching `selector` in a gallery section (or, when `within`
   * lists selectors, inside those elements) that is smaller than `min` CSS px in either dimension
   * and has no `<label>` of at least `min` by `min`. `spaced` applies SC 2.5.8's spacing test: a
   * circle of diameter `min` centred on the element meets no other target (its box or its labels'
   * boxes) and no other undersized target's circle. `section` is null outside a section. With
   * `heightOnly` the width does not count.
   */
  undersizedTargets: ({ selector, min, within, heightOnly = false }) => {
    const roots = (within ?? []).map((css) => document.querySelector(css)).filter(Boolean);
    const candidates = new Set([
      ...document.querySelectorAll(`section[data-testid^="gallery.section."] :is(${selector})`),
      ...roots.flatMap((root) => [
        ...(root.matches(selector) ? [root] : []),
        ...root.querySelectorAll(selector),
      ]),
    ]);
    const targets = [...candidates].filter(
      (el) => !el.matches(':disabled') && el.checkVisibility({ visibilityProperty: true })
    );
    const reported = (el) => within === null || roots.some((root) => root.contains(el));
    const boxes = targets.map((el) => el.getBoundingClientRect());
    const areas = targets.map((el, i) => [
      boxes[i],
      ...[...(el.labels ?? [])].map((label) => label.getBoundingClientRect()),
    ]);
    const fits = (box) => (heightOnly || box.width >= min - 0.01) && box.height >= min - 0.01;
    const centre = (box) => [box.left + box.width / 2, box.top + box.height / 2];
    const undersized = [];
    targets.forEach((el, i) => {
      const box = boxes[i];
      if (!reported(el) || box.width === 0 || box.height === 0 || areas[i].some(fits)) return;
      const [cx, cy] = centre(box);
      const spaced = targets.every((other, j) => {
        if (j === i || other.contains(el) || el.contains(other)) return true;
        const clear = areas[j].every((area) => {
          if (area.width === 0 || area.height === 0) return true;
          const dx = Math.max(area.left - cx, 0, cx - area.right);
          const dy = Math.max(area.top - cy, 0, cy - area.bottom);
          return Math.hypot(dx, dy) >= min / 2;
        });
        if (!clear) return false;
        if (areas[j].some(fits)) return true;
        const [ox, oy] = centre(boxes[j]);
        return Math.hypot(ox - cx, oy - cy) >= min;
      });
      const { section, label } = window.__galleryDescribe(el);
      undersized.push({
        section,
        label,
        width: Math.round(box.width * 10) / 10,
        height: Math.round(box.height * 10) / 10,
        spaced,
      });
    });
    return { count: targets.filter(reported).length, undersized };
  },
  /**
   * Every visible text run (a non-blank text node) in the gallery sections, checked two ways.
   * `clipped`: an ancestor up to the section whose `overflow` is `hidden` or `clip` cuts part of
   * the run off. `overlaps`: the runs of two different elements in one section intersect by more
   * than 1 CSS px each way. A virtual list or table cell keeps its text on one line and ends it in an
   * ellipsis, so a run in one counts only as far as its cell reaches:
   * being cut at the cell's inline end is not `clipped`, while being cut off above or below is, as is
   * any text cut by an ellipsis elsewhere. Each item has a `key` that is the same on a second call for the same
   * finding, so a caller can compare two layouts of one page. What is scrolled out of a box that
   * scrolls, such as a list's rows below its edge, is not visible and does not count.
   *
   * With `roots` (selectors) it measures those elements in place of the sections, and their items
   * name no section. `sizes` has each run's computed font size, under a `key` of the same kind.
   */
  textLayout: (roots) => {
    const clipped = [];
    const overlaps = [];
    const sizes = [];
    let runs = 0;
    const truncates = (cell) => {
      const { overflowX, textOverflow, whiteSpace } = getComputedStyle(cell);
      return overflowX === 'hidden' && textOverflow === 'ellipsis' && whiteSpace === 'nowrap';
    };
    const withinInline = ({ left, right, top, bottom }, cell) => {
      const box = cell.getBoundingClientRect();
      const start = box.left + cell.clientLeft;
      return {
        left: Math.max(left, start),
        right: Math.min(right, start + cell.clientWidth),
        top,
        bottom,
      };
    };
    /** The parts of `rects`, the text of `el`, that no scrolling box up to `section` has out of view. */
    const inView = (rects, el, section) => {
      let shown = rects;
      for (let box = el; box !== section.parentElement; box = box.parentElement) {
        const style = getComputedStyle(box);
        const scrolls = (overflow) => overflow === 'auto' || overflow === 'scroll';
        if (!scrolls(style.overflowX) && !scrolls(style.overflowY)) continue;
        const outer = box.getBoundingClientRect();
        const left = outer.left + box.clientLeft;
        const top = outer.top + box.clientTop;
        shown = shown.map((r) => ({
          left: Math.max(r.left, left),
          right: Math.min(r.right, left + box.clientWidth),
          top: Math.max(r.top, top),
          bottom: Math.min(r.bottom, top + box.clientHeight),
        }));
      }
      return shown.filter((r) => r.right > r.left && r.bottom > r.top);
    };
    const boxes = roots
      ? roots.flatMap((css) => [...document.querySelectorAll(css)])
      : document.querySelectorAll('section[data-testid^="gallery.section."]');
    for (const section of boxes) {
      const id = roots ? null : section.id;
      const inSection = [];
      const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = /** @type {HTMLElement} */ (node.parentElement);
        if (
          !(/** @type {Text} */ (node).data.trim()) ||
          !el?.checkVisibility({ visibilityProperty: true })
        )
          continue;
        // `checkVisibility()` is true for an element whose own content is skipped (a collapsed
        // accordion panel is `hidden="until-found"`, `content-visibility: hidden`).
        if (el.closest('[hidden]')) continue;
        // Visually hidden text (`sr-only`: an absolute 1px box clipped to nothing) is there for
        // assistive technology and is never seen, so it can neither be cut off nor overlap anything.
        // Under 2px rather than 1px: inside a rotating spinner the 1px box's bounding box is 1.41px.
        let hiddenBox = false;
        for (
          let box = el;
          box && box !== section.parentElement;
          box = /** @type {HTMLElement} */ (box.parentElement)
        ) {
          const style = getComputedStyle(box);
          if (
            style.position !== 'absolute' ||
            (style.clipPath === 'none' && style.clip === 'auto')
          ) {
            continue;
          }
          const size = box.getBoundingClientRect();
          if (size.width < 2 && size.height < 2) {
            hiddenBox = true;
            break;
          }
        }
        if (hiddenBox) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const cell = el.closest('[data-vlist] :is([role="gridcell"], [role="columnheader"])');
        const laidOut = [...range.getClientRects()]
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => (cell && truncates(cell) ? withinInline(r, cell) : r));
        const rects = inView(laidOut, el, section);
        if (rects.length === 0) continue;
        runs += 1;
        const text = /** @type {Text} */ (node).data.trim().replaceAll(/\s+/g, ' ').slice(0, 40);
        const described = window.__galleryDescribe(el);
        const run = { el, rects, text, ...described };
        inSection.push(run);
        sizes.push({
          key: `${run.path} ${text}`,
          section: id,
          target: `${run.label} "${text}"`,
          size: Number.parseFloat(getComputedStyle(el).fontSize),
        });
        for (
          let box = el;
          box && box !== section.parentElement;
          box = /** @type {HTMLElement} */ (box.parentElement)
        ) {
          const style = getComputedStyle(box);
          const clipX = style.overflowX === 'hidden' || style.overflowX === 'clip';
          const clipY = style.overflowY === 'hidden' || style.overflowY === 'clip';
          if (!clipX && !clipY) continue;
          const outer = box.getBoundingClientRect();
          const left = outer.left + box.clientLeft;
          const top = outer.top + box.clientTop;
          const cut = rects.some(
            (r) =>
              (clipX && (r.left < left - 1 || r.right > left + box.clientWidth + 1)) ||
              (clipY && (r.top < top - 1 || r.bottom > top + box.clientHeight + 1))
          );
          if (!cut) continue;
          const by = box === el ? 'itself' : window.__galleryDescribe(box).label;
          clipped.push({
            key: `clip ${run.path} ${text}`,
            section: id,
            target: `${run.label} "${text}"`,
            message: `text "${text}" in ${run.label} is cut off by ${by}`,
          });
          break;
        }
      }
      for (let i = 0; i < inSection.length; i += 1) {
        for (let j = i + 1; j < inSection.length; j += 1) {
          const a = inSection[i];
          const b = inSection[j];
          if (a.el === b.el) continue;
          const meets = a.rects.some((ra) =>
            b.rects.some(
              (rb) =>
                Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left) > 1 &&
                Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top) > 1
            )
          );
          if (!meets) continue;
          overlaps.push({
            key: `overlap ${a.path} ${a.text} ${b.path} ${b.text}`,
            section: id,
            target: `${a.label} "${a.text}" / ${b.label} "${b.text}"`,
            message: `text "${a.text}" in ${a.label} overlaps "${b.text}" in ${b.label}`,
          });
        }
      }
    }
    return { clipped, overlaps, runs, sizes };
  },
  /** The next frame after the fonts are there and what a change of size sets off has run. */
  settled: async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  },
  /**
   * Where focus is relative to the open overlay (`__galleryOverlay`, and everything else it added)
   * and its `trigger`, and what kind of overlay it is.
   */
  focusPlacement: (trigger) => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (el === document.body || el === document.documentElement) el = null;
    const layer = window.__galleryOverlay;
    const added = window.__galleryAdded ?? [layer];
    const modalSelector = 'dialog:modal, [aria-modal="true"]';
    return {
      label: el ? window.__galleryDescribe(el).label : '<body>',
      inLayer: el !== null && added.some((root) => root?.contains(el)),
      // A context menu returns focus to its area, also when a button inside the area opened it.
      onTrigger:
        el !== null &&
        (trigger.contains(el) ||
          (el.matches('[data-context-menu-trigger]') && el.contains(trigger))),
      modal:
        layer !== null &&
        (layer.matches(modalSelector) ||
          layer.closest(modalSelector) !== null ||
          layer.querySelector(modalSelector) !== null),
      role: layer?.getAttribute('role') ?? layer?.localName ?? null,
      tabbable:
        layer !== null &&
        [...layer.querySelectorAll('*')].some(
          (node) => node.tabIndex >= 0 && !node.matches(':disabled') && node.checkVisibility()
        ),
      activeDescendant:
        trigger.hasAttribute('aria-activedescendant') ||
        trigger.getAttribute('role') === 'combobox',
      // A button that shows its navigation keeps the focus: Tab leads into it (APG disclosure).
      disclosure: layer?.localName === 'nav' && trigger.getAttribute('aria-controls') === layer.id,
    };
  },
  /**
   * Finds the enabled controls of `sections` that change something when operated, and keeps them for
   * `operate`. Those that open an overlay are left out: `visitOverlays` operates them. Returns how
   * many there are.
   */
  findOperable: (sections) => {
    const selector = [
      'button',
      ...['button', 'checkbox', 'columnheader', 'radio', 'slider', 'switch', 'tab'].map(
        (role) => `[role="${role}"]`
      ),
      '[role="grid"][tabindex="0"]',
      '[role="separator"][tabindex="0"]',
    ].join(', ');
    window.__galleryOperable = sections.flatMap((id) =>
      [...document.querySelectorAll(`section[id="${id}"] .gallery-demo :is(${selector})`)].filter(
        (el) =>
          !el.matches(':disabled, [aria-disabled="true"], [data-gallery-open], [aria-haspopup]') &&
          el.checkVisibility()
      )
    );
    return window.__galleryOperable.length;
  },
  /**
   * Scrolls operable control `index` into view and says how to operate it: `{ x, y, clicks }`, or
   * `{ key }` with the control focused. Null when an earlier control removed or disabled it.
   */
  operate: (index) => {
    const el = window.__galleryOperable[index];
    if (!el.isConnected || !el.checkVisibility() || el.matches(':disabled')) return null;
    el.scrollIntoView({ block: 'center' });
    if (el.matches('[role="slider"], [role="separator"], [role="grid"]')) {
      el.focus();
      return { key: el.matches('[role="grid"]') ? 'ArrowDown' : 'ArrowRight' };
    }
    const { left, top, width, height } = el.getBoundingClientRect();
    // Opening and closing a panel can animate differently.
    const clicks = el.hasAttribute('aria-expanded') ? 2 : 1;
    return { x: left + width / 2, y: top + height / 2, clicks };
  },
  /** Moves focus into the open overlay (its first focusable element), so Escape reaches it. */
  focusIntoOverlay: () => {
    const layer = window.__galleryOverlay;
    const target = [...(layer?.querySelectorAll('*') ?? [])].find(
      (node) => node.tabIndex >= 0 && node.checkVisibility()
    );
    (target ?? layer)?.focus();
  },
  /**
   * The focused element (through shadow roots) and its computed outline, or null when focus is on
   * <body>. `repeat` is true when the element was already a stop of this walk.
   */
  forcedColorsFocus: () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (!el || el === document.body || el === document.documentElement) return null;
    if (window.__galleryStops.includes(el)) return { repeat: true };
    window.__galleryStops.push(el);
    const style = getComputedStyle(el);
    const { section, label } = window.__galleryDescribe(el);
    return {
      repeat: false,
      section,
      label,
      inLayer: window.__galleryOverlay?.contains(el) ?? false,
      outline: style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0,
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
    };
  },
};
/* oxlint-enable no-undef */

async function loadExceptions() {
  const entries = JSON.parse(await readFile(EXCEPTIONS_FILE, 'utf8'));
  if (!Array.isArray(entries)) throw new SetupError(`${EXCEPTIONS_FILE} must be a JSON array.`);
  for (const [index, entry] of entries.entries()) {
    const ok =
      typeof entry?.rule === 'string' &&
      typeof entry.section === 'string' &&
      typeof entry.reason === 'string' &&
      entry.reason !== '' &&
      (entry.themes === undefined ||
        (Array.isArray(entry.themes) && entry.themes.every((id) => THEMES.includes(id)))) &&
      (entry.target === undefined || typeof entry.target === 'string');
    if (!ok) {
      throw new SetupError(
        `${EXCEPTIONS_FILE} entry ${index} must be { rule, section, themes?, target?, reason } with a known theme list and a non-empty reason.`
      );
    }
  }
  return entries.map((entry) => ({ ...entry, matched: 0 }));
}

async function loadCheckExceptions() {
  const entries = JSON.parse(await readFile(CHECK_EXCEPTIONS_FILE, 'utf8'));
  if (!Array.isArray(entries)) {
    throw new SetupError(`${CHECK_EXCEPTIONS_FILE} must be a JSON array.`);
  }
  for (const [index, entry] of entries.entries()) {
    const owned = Number.isInteger(entry?.issue) && entry.issue > 0;
    const ownRule = entry?.check === 'touch-target';
    const wcag = entry?.check === 'target-size' && TARGET_SIZE_WCAG_EXCEPTIONS.includes(entry.wcag);
    const ok =
      CHECKS.includes(entry?.check) &&
      typeof entry.section === 'string' &&
      (entry.target === undefined || typeof entry.target === 'string') &&
      typeof entry.reason === 'string' &&
      entry.reason !== '' &&
      (ownRule ? !owned && !wcag : owned !== wcag) &&
      (entry.issue === undefined || owned) &&
      (entry.wcag === undefined || wcag) &&
      (entry.when === undefined || CONDITIONS.includes(entry.when));
    if (!ok) {
      throw new SetupError(
        `${CHECK_EXCEPTIONS_FILE} entry ${index} must be { check, section, target?, issue | wcag, when?, reason }: ` +
          `check one of ${CHECKS.join(', ')}; issue the number of the open issue that owns the failure, ` +
          `or, for target-size only, wcag one of ${TARGET_SIZE_WCAG_EXCEPTIONS.join(', ')}; ` +
          `neither for touch-target; ` +
          `when one of ${CONDITIONS.join(', ')}; a non-empty reason.`
      );
    }
  }
  return entries.map((entry) => ({ ...entry, matched: 0 }));
}

/**
 * Splits a check's problems (`{ section, target, message, spaced? }`) into the ones an entry of
 * scripts/gallery-check-exceptions.json covers and the rest, in a run under `condition` (null, or
 * one of CONDITIONS). Returns the failure lines.
 */
function applyCheckExceptions(check, problems, exceptions, condition) {
  const failing = [];
  let excepted = 0;
  for (const problem of problems) {
    const entry = exceptions.find(
      (candidate) =>
        (candidate.when === undefined || candidate.when === condition) &&
        candidate.check === check &&
        candidate.section === problem.section &&
        (candidate.target === undefined || problem.target.includes(candidate.target)) &&
        (candidate.wcag !== 'spacing' || problem.spaced === true)
    );
    if (entry) {
      entry.matched += 1;
      excepted += 1;
    } else {
      failing.push(`${problem.section}: ${problem.message}`);
    }
  }
  return { failing, excepted };
}

function findException(exceptions, { rule, section, theme, target }) {
  return exceptions.find(
    (entry) =>
      entry.rule === rule &&
      entry.section === section &&
      (entry.themes === undefined || entry.themes.includes(theme)) &&
      (entry.target === undefined || target.includes(entry.target))
  );
}

/** Runs axe over `include` (selectors) or the whole page and folds new violations into `state`. */
async function runAxe(page, state, include, fallbackSection) {
  let builder = new AxeBuilder({ page }).withTags(AXE_TAGS);
  if (include) for (const selector of include) builder = builder.include(selector);
  const results = await builder.analyze();
  for (const violation of results.violations) {
    for (const node of violation.nodes) {
      const target = node.target
        .map((part) => (Array.isArray(part) ? part.join(' ') : part))
        .join(' ');
      const scoped = typeof node.target[0] === 'string' ? node.target[0] : null;
      const section =
        (scoped ? await page.evaluate(inPage.sectionOf, scoped).catch(() => null) : null) ??
        fallbackSection ??
        PAGE_SECTION;
      const key = `${section}\u0000${violation.id}\u0000${target}`;
      if (state.seen.has(key)) continue;
      state.seen.add(key);
      const contrast = [...node.any, ...node.all, ...node.none].find(
        (check) => check.id === 'color-contrast'
      )?.data;
      const entry = findException(state.exceptions, {
        rule: violation.id,
        section,
        theme: state.theme,
        target,
      });
      if (entry) {
        entry.matched += 1;
        state.excepted += 1;
        continue;
      }
      state.violations.push({
        section,
        rule: violation.id,
        impact: violation.impact,
        helpUrl: violation.helpUrl,
        description: violation.help,
        target,
        contrast: contrast
          ? `${contrast.fgColor} on ${contrast.bgColor}, ratio ${contrast.contrastRatio} (needs ${contrast.expectedContrastRatio})`
          : null,
      });
    }
  }
}

/**
 * Checks one theme on a fresh page, at 1280 CSS px wide, or with `narrow` at REFLOW_VIEWPORT, where
 * it also measures the page, each demo and each open overlay for reflow (WCAG 1.4.10). Returns
 * `{ failures, violations, excepted, overlays, marks }`, `marks` being how many marks had their
 * contrast measured.
 */
async function checkTheme(browser, baseUrl, theme, options) {
  const { sections: selected, allSections, lightBg, exceptions, narrow = false } = options;
  const failures = [];
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const foreignRequests = [];
  // `system` follows the OS preference; emulate a light one so the result does not depend on the machine.
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'reduce',
    viewport: narrow ? REFLOW_VIEWPORT : { width: 1280, height: 900 },
  });
  try {
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('requestfailed', (request) =>
      failedRequests.push(`${request.url()} (${request.failure()?.errorText ?? 'failed'})`)
    );
    page.on('response', (response) => {
      if (response.status() >= 400) failedRequests.push(`${response.status()} ${response.url()}`);
    });
    page.on('request', (request) => {
      const url = request.url();
      if (/^(data|blob|about):/.test(url)) return;
      if (new URL(url).origin !== baseUrl) foreignRequests.push(url);
    });

    await page.goto(`${baseUrl}/index.html?theme=${theme}`, { waitUntil: 'load' });
    await page.waitForSelector('section[data-testid^="gallery.section."]', { timeout: 10_000 });
    await page.evaluate(inPage.installDescribe);
    await installContrast(page);

    // Theme applied, and the colours really changed.
    const applied = await page.evaluate(inPage.theme);
    if (applied.dataTheme !== theme) {
      failures.push(`data-theme is ${JSON.stringify(applied.dataTheme)}, expected "${theme}"`);
    }
    const expectedScheme = DARK_THEMES.has(theme) ? 'dark' : 'light';
    if (applied.colorScheme !== expectedScheme) {
      failures.push(`color-scheme is "${applied.colorScheme}", expected "${expectedScheme}"`);
    }
    if (applied.appBg === '') {
      failures.push('--sb-app-bg is empty on <html>: the tokens did not load');
    } else if (theme === 'system' || theme === 'light') {
      if (lightBg !== null && applied.appBg !== lightBg) {
        failures.push(`--sb-app-bg is ${applied.appBg} but the light theme's is ${lightBg}`);
      }
    } else if (applied.appBg === lightBg) {
      failures.push(
        `--sb-app-bg is ${applied.appBg}, the same as the light theme: the theme changed no colour`
      );
    }
    if (applied.pageBg === 'rgba(0, 0, 0, 0)') {
      failures.push('the page background is transparent: --sb-app-bg is not applied');
    }

    // Sections: the rendered set equals the files, and each demo rendered.
    const rendered = await page.evaluate(inPage.sections);
    const renderedIds = rendered.map((section) => section.id).toSorted();
    const missing = allSections.filter((id) => !renderedIds.includes(id));
    const extra = renderedIds.filter((id) => !allSections.includes(id));
    if (missing.length > 0)
      failures.push(`sections with a file but not rendered: ${missing.join(', ')}`);
    if (extra.length > 0) failures.push(`sections rendered without a file: ${extra.join(', ')}`);
    for (const id of selected) {
      const found = rendered.find((section) => section.id === id);
      if (!found) continue;
      if (found.failed)
        failures.push(
          `section "${id}" is in the shell's error state ("This section failed to render")`
        );
      else if (found.empty) failures.push(`section "${id}" rendered an empty demo`);
    }

    const state = { theme, exceptions, seen: new Set(), violations: [], excepted: 0 };
    const full = selected.length === allSections.length;
    const include = full ? null : selected.map((id) => `section[id="${id}"]`);
    await runAxe(page, state, include, null);
    const measureReflow = async (overlay, where) => {
      if (!narrow) return;
      for (const { section, message } of await page.evaluate(inPage.overflow, {
        sections: selected,
        overlay,
      })) {
        failures.push(`${where ?? section ?? PAGE_SECTION}: ${message}`);
      }
    };
    await measureReflow(false);
    let marks = 0;
    const measureContrast = async (roots, where) => {
      if (narrow) return;
      const contrasts = await markContrasts(page, roots);
      marks += contrasts.length;
      for (const { message, section } of contrastProblems(contrasts)) {
        failures.push(`${where ?? section ?? PAGE_SECTION}: ${message}`);
      }
    };
    await measureContrast(
      selected.map((id) => `section[id="${id}"] .gallery-demo`),
      null
    );

    // Overlays: open each trigger, run axe on what opening it changed, close it with Escape. The scan
    // covers the trigger's section (its expanded state, an inline panel) and every element the
    // overlay added, wherever it sits; no overlay writes outside those, and the scan above covered
    // the rest. A rule that looks past its own node still sees the whole document (axe builds its
    // tree from the document: idrefs, duplicate ids, the element stack behind a text, nearby
    // targets). The rules on <html>, <head> and <body> (`bypass`, `document-title`, `html-has-lang`,
    // `html-lang-valid`, `meta-viewport`, `aria-hidden-body`…) fall outside this scope and do not run;
    // opening an overlay changes none of what they test.
    const overlays = await visitOverlays(page, selected, OPEN_ACTIONS, failures, async (open) => {
      await runAxe(page, state, [`section[id="${open.id}"]`, ...open.overlay.added], open.id);
      await measureReflow(true, open.label);
      if (narrow) return;
      // Opened with the mouse, a menu or list may highlight nothing until an arrow key moves in it.
      if (await page.evaluate(inPage.arrowsMove)) await page.keyboard.press('ArrowDown');
      await measureContrast(open.overlay.added, open.label);
    });

    if (pageErrors.length > 0) failures.push(`page errors:\n      ${pageErrors.join('\n      ')}`);
    if (consoleErrors.length > 0)
      failures.push(`console errors:\n      ${consoleErrors.join('\n      ')}`);
    if (failedRequests.length > 0)
      failures.push(`failed requests:\n      ${failedRequests.join('\n      ')}`);
    if (foreignRequests.length > 0) {
      failures.push(`requests to another origin:\n      ${foreignRequests.join('\n      ')}`);
    }
    return { failures, violations: state.violations, excepted: state.excepted, overlays, marks };
  } finally {
    await context.close();
  }
}

/**
 * Every visible `data-gallery-open` trigger in `sections`, as `{ id, trigger, label }`. A hidden one
 * is inside an overlay; `visitOverlays` opens it from there.
 */
async function galleryTriggers(page, sections) {
  const found = [];
  for (const id of sections) {
    const triggers = page.locator(`section[id="${id}"] [data-gallery-open]`);
    const count = await triggers.count();
    for (let index = 0; index < count; index += 1) {
      const trigger = triggers.nth(index);
      if (!(await trigger.isVisible())) continue;
      const name = (await trigger.getAttribute('aria-label')) ?? (await trigger.textContent());
      found.push({
        id,
        trigger,
        label: `${id} trigger ${index + 1} ("${(name ?? '').trim().slice(0, 40)}")`,
      });
    }
  }
  return found;
}

/**
 * Waits for focus that comes a moment later: in a modal dialog that opens on a filled field or a
 * command palette (#461, #468), and in a submenu (#465). Focus that never comes is for the caller to
 * report.
 */
const focusPlaced = (page) =>
  page.waitForFunction(inPage.focusPlaced, null, { timeout: 1000 }).catch(() => {});

/**
 * Operates `trigger` with the action `actions` holds for its `data-gallery-open` value and waits
 * for a new overlay. Returns `inPage.overlaySelectors`' result; throws when nothing opened.
 */
async function openOverlay(page, trigger, actions) {
  const mode = (await trigger.getAttribute('data-gallery-open')) ?? '';
  const open = actions.get(mode);
  if (!open) {
    const known = [...actions.keys()].map((key) => `"${key}"`).join(', ');
    throw new Error(`data-gallery-open="${mode}" is not one of ${known}`);
  }
  // A pointer left where the last click was hovers whatever scrolls under it. A tooltip that opens so
  // counts as already open below, or opens again after Escape.
  if (mode === 'focus') await page.mouse.move(0, 0);
  // Scrolled to first, so that opening it does not scroll the page under the popup it places.
  await trigger.scrollIntoViewIfNeeded({ timeout: 5000 });
  await page.evaluate(inPage.rememberOverlays, OVERLAY_SELECTOR);
  await open(trigger, page);
  await page
    .waitForFunction(inPage.findNewOverlay, OVERLAY_SELECTOR, { timeout: 3000 })
    .catch(() => {
      throw new Error('opened no overlay');
    });
  // A popup is placed in the frames after it opens.
  await page.evaluate(
    // oxlint-disable-next-line no-undef -- runs inside the page
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
  await focusPlaced(page);
  return page.evaluate(inPage.overlaySelectors, OVERLAY_SELECTOR);
}

/**
 * Opens every overlay of `sections` in turn with `actions`, calls `visit` while it is open and closes
 * it. An overlay may hold `data-gallery-open` triggers of its own (a submenu's item, a select in a
 * dialog): each is then opened the same way from inside it, and closing it must leave the outer
 * overlay open if it was. `visit` gets `{ id, trigger, label, overlay, outer }`, `outer` being the
 * outer overlay's trigger, or null; what it returns is called right after the overlay closed.
 * Failures to open or close are pushed to `errors`. Returns how many overlays it visited.
 */
async function visitOverlays(page, sections, actions, errors, visit) {
  let visited = 0;
  const gone = () => page.evaluate(inPage.overlayGone);
  const attempt = async (label, step) => {
    try {
      return await step();
    } catch (error) {
      errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
      // One for a nested overlay, one for the overlay around it.
      for (let layer = 0; layer < 2; layer += 1) {
        await page.keyboard.press('Escape').catch(() => {});
      }
      return [];
    }
  };
  for (const { id, trigger, label } of await galleryTriggers(page, sections)) {
    const names = await attempt(label, async () => {
      const overlay = await openOverlay(page, trigger, actions);
      const nested = await page.evaluate(inPage.nestedTriggers);
      visited += 1;
      const closed = await visit({ id, trigger, label, overlay, outer: null });
      if (!(await gone())) await closeOverlay(page, trigger, overlay);
      await closed?.();
      return nested;
    });
    for (const [index, name] of names.entries()) {
      const nestedLabel = `${label}, its "${name}"`;
      await attempt(nestedLabel, async () => {
        const around = await openOverlay(page, trigger, actions);
        const inner = await page.evaluateHandle(inPage.enterNested, index);
        const overlay = await openOverlay(page, inner, actions);
        visited += 1;
        const closed = await visit({
          id,
          trigger: inner,
          label: nestedLabel,
          overlay,
          outer: trigger,
        });
        if (!(await gone())) {
          const stays = await page.evaluate(inPage.parentOpen);
          await closeOverlay(page, inner, overlay);
          if (stays && !(await page.evaluate(inPage.parentOpen))) {
            throw new Error('closing it also closed the overlay it was opened from');
          }
        }
        await closed?.();
        await page.evaluate(inPage.leaveNested);
        if (!(await gone())) await closeOverlay(page, trigger, around);
      });
    }
  }
  for (const hidden of await page.evaluate(inPage.unseenTriggers, sections)) {
    errors.push(
      `${hidden} has data-gallery-open but is hidden, and no overlay that opened shows it`
    );
  }
  return visited;
}

/** Closes the open overlay with Escape, or with the button the trigger's `data-gallery-close` names. */
async function closeOverlay(page, trigger, overlay) {
  const closeButton = await trigger.getAttribute('data-gallery-close');
  if (closeButton === null) {
    await page.keyboard.press('Escape');
  } else {
    await page
      .locator(overlay.primary)
      .getByRole('button', { name: closeButton, exact: true })
      .click({ timeout: 3000 });
  }
  await page.waitForFunction(inPage.overlayGone, undefined, { timeout: 3000 }).catch(() => {
    throw new Error(
      closeButton === null
        ? 'did not close on Escape'
        : `did not close on its "${closeButton}" button`
    );
  });
}

/**
 * `tabWalk` and `expectFocusContained` from the built `@statebloom/testing`
 * (packages/testing/dist), the helpers an adopter uses for the same checks.
 */
async function loadKeyboardHelpers() {
  if (!existsSync(TESTING_DIST)) {
    throw new SetupError(
      'packages/testing/dist/index.js does not exist. Run without --skip-build, or: pnpm --filter @statebloom/testing run build'
    );
  }
  return import(pathToFileURL(TESTING_DIST).href);
}

/**
 * Loads a fresh light-theme page of the gallery in `context`, with `query` added to its address;
 * returns the page.
 */
async function openGalleryPage(context, baseUrl, query = '') {
  const page = await context.newPage();
  await page.goto(`${baseUrl}/index.html?theme=light${query}`, { waitUntil: 'load' });
  await page.waitForSelector('section[data-testid^="gallery.section."]', { timeout: 10_000 });
  await page.evaluate(inPage.installDescribe);
  return page;
}

/**
 * Forced colors: every control reached with Tab draws a focus outline. `checked(section)` says
 * whether a stop's section (null for the page frame) is in this run. Returns `{ errors, problems,
 * summary }`: `errors` cannot be excepted, `problems` are `{ section, target, message }`.
 */
async function checkForcedColorsFocus(browser, baseUrl, checked, { tabWalk }) {
  const errors = [];
  const problems = [];
  const context = await browser.newContext({
    colorScheme: 'light',
    forcedColors: 'active',
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 900 },
  });
  try {
    const page = await openGalleryPage(context, baseUrl);
    // The keyboard check reports the walk's other problems; this one is about the outline only.
    const walk = await tabWalk(page, {
      group: SECTION_SELECTOR,
      indicator: 'outline',
      maxStops: MAX_TAB_STOPS,
    });
    if (walk.stops.length === 0) errors.push('Tab reached no control');
    for (const problem of walk.problems) {
      if (problem.kind === 'limit') errors.push(problem.message);
      if (problem.kind !== 'indicator' || !checked(problem.stop.group)) continue;
      problems.push({
        section: problem.stop.group ?? PAGE_SECTION,
        target: problem.stop.label,
        message: `${problem.stop.label} has no focus outline`,
      });
    }
    const stops = walk.stops;
    const report = (stop, section, where) => {
      if (stop.outline) return;
      problems.push({
        section,
        target: stop.label,
        message: `${where}${stop.label} has no focus outline (outline ${stop.outlineStyle} ${stop.outlineWidth})`,
      });
    };

    // The controls inside each overlay: open it from the keyboard, then check the element that
    // has focus and every stop Tab reaches while focus stays inside the overlay.
    let layerStops = 0;
    const sections = (await page.evaluate(inPage.sections)).map((section) => section.id);
    const checkedSections = sections.filter(checked);
    await visitOverlays(page, checkedSections, KEY_OPEN_ACTIONS, errors, async ({ id, label }) => {
      await page.evaluate(() => {
        // oxlint-disable-next-line no-undef -- runs inside the page
        window.__galleryStops = [];
      });
      for (let press = 0; press <= MAX_LAYER_STOPS; press += 1) {
        if (press > 0) await page.keyboard.press('Tab');
        const stop = await page.evaluate(inPage.forcedColorsFocus);
        if (stop === null || stop.repeat || !stop.inLayer) break;
        layerStops += 1;
        report(stop, id, `${label} overlay: `);
      }
      // Tab may have left an overlay that stays open; close it from inside, where Escape works.
      await page.evaluate(() =>
        // oxlint-disable-next-line no-undef -- runs inside the page
        window.__galleryStops.findLast((el) => window.__galleryOverlay?.contains(el))?.focus()
      );
    });
    return {
      errors,
      problems,
      summary: `${stops.length + layerStops} Tab stop(s) on the page and in overlays`,
    };
  } finally {
    await context.close();
  }
}

/**
 * Forced colors, on the page and in each open overlay: every state shown (checked, selected, current,
 * highlighted, invalid, disabled, filled up to a value) can still be seen, by the screenshots
 * scripts/lib/gallery-states.mjs compares, and every control, field, popup and icon keeps a shape, by
 * the computed colours of scripts/lib/gallery-contrast.mjs. Playwright's WebKit reports forced colors
 * as active and keeps author colours, as does Safari, which has no such mode, so there is nothing to
 * measure there.
 */
async function checkForcedColorsRendering(browser, engine, baseUrl, checked) {
  const errors = [];
  const problems = [];
  const shapeProblems = [];
  const context = await browser.newContext({
    colorScheme: 'light',
    forcedColors: 'active',
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 900 },
  });
  try {
    const page = await openGalleryPage(context, baseUrl);
    if (!(await prepareStates(page))) {
      if (engine !== 'webkit') errors.push('forced colors did not replace a background colour');
      const summary = 'not measured: this engine keeps author colours';
      return {
        'forced-colors-state': { errors, problems, summary },
        'forced-colors-shape': { errors: [], problems: shapeProblems, summary },
      };
    }
    await installContrast(page);
    const sections = (await page.evaluate(inPage.sections))
      .map((section) => section.id)
      .filter(checked);
    let count = 0;
    let marks = 0;
    const measure = async (roots, section, where) => {
      const found = await stateProblems(page, roots);
      count += found.count;
      for (const problem of found.problems) {
        problems.push({
          section: section ?? problem.section,
          target: problem.target,
          message: `${where}${problem.message}`,
        });
      }
      const contrasts = await forcedMarkContrasts(page, roots);
      marks += contrasts.length;
      for (const problem of contrastProblems(contrasts)) {
        shapeProblems.push({
          section: section ?? problem.section,
          target: problem.target,
          message: `${where}${problem.message}`,
        });
      }
    };
    await measure(
      sections.map((id) => `section[id="${id}"] .gallery-demo`),
      null,
      ''
    );
    await visitOverlays(page, sections, OPEN_ACTIONS, errors, async ({ id, label, overlay }) => {
      // Opened with the mouse, a menu or list may highlight nothing until an arrow key moves in it.
      if (await page.evaluate(inPage.arrowsMove)) await page.keyboard.press('ArrowDown');
      await measure(overlay.added, id, `${label} overlay: `);
    });
    // Emulation that stopped on the way would let every comparison above pass.
    if (!(await replacesColours(page))) errors.push('forced colors stopped during the check');
    return {
      'forced-colors-state': {
        errors,
        problems,
        summary: `${count} state(s) on the page and in overlays`,
      },
      'forced-colors-shape': {
        errors: [],
        problems: shapeProblems,
        summary: `${marks} control(s), popup(s) and icon(s) on the page and in overlays`,
      },
    };
  } finally {
    await context.close();
  }
}

/**
 * Reduced motion, on one light-theme page: what starts to animate while the page loads, while each
 * overlay opens, moves its highlight or month and closes, and while each other control is operated
 * once, with the mouse, or with an arrow key where that is what changes it. `motionProblem` in
 * scripts/lib/gallery-motion.mjs decides what may.
 */
async function checkReducedMotion(browser, baseUrl, checked) {
  const errors = [];
  const problems = new Map();
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 900 },
  });
  try {
    await recordMotion(context);
    const page = await openGalleryPage(context, baseUrl);
    let count = 0;
    const judge = async (trigger, where) => {
      for (const { section, name, label, problem } of await takeMotion(page)) {
        const inSection = trigger ?? section;
        if (!checked(inSection)) continue;
        count += 1;
        if (problem === null) continue;
        const message = `${where}${label}: ${name} ${problem}`;
        problems.set(`${inSection} ${message}`, {
          section: inSection ?? PAGE_SECTION,
          target: label,
          message,
        });
      }
    };
    await judge(null, '');
    if (!(await recorderWorks(page))) {
      errors.push('the recorder missed a movement started to test it, or motion is not reduced');
    }
    const sections = (await page.evaluate(inPage.sections)).map((section) => section.id);
    const checkedSections = sections.filter(checked);
    await visitOverlays(page, checkedSections, OPEN_ACTIONS, errors, async ({ id, label }) => {
      if (await page.evaluate(inPage.arrowsMove)) await page.keyboard.press('ArrowDown');
      else if (
        await page.evaluate(
          // oxlint-disable-next-line no-undef -- runs inside the page
          () => /** @type {Element} */ (document.activeElement).closest('[role="grid"]') !== null
        )
      )
        await page.keyboard.press('PageDown');
      return () => judge(id, `${label} overlay: `);
    });
    const operable = await page.evaluate(inPage.findOperable, checkedSections);
    let operated = 0;
    for (let index = 0; index < operable; index += 1) {
      const how = await page.evaluate(inPage.operate, index);
      if (how === null) continue;
      operated += 1;
      if (how.key !== undefined) await page.keyboard.press(how.key);
      for (let click = 0; click < (how.clicks ?? 0); click += 1)
        await page.mouse.click(how.x, how.y);
    }
    await judge(null, '');
    return {
      errors,
      problems: [...problems.values()],
      summary: `${count} animation(s) recorded, in overlays and with ${operated} control(s) operated`,
    };
  } finally {
    await context.close();
  }
}

/**
 * Target size (WCAG 2.2 SC 2.5.8) and text spacing (SC 1.4.12) on a light-theme page per density,
 * and the size of targets with a coarse pointer.
 *
 * Target size: every visible, enabled interactive element in a checked section must measure at
 * least 24 by 24 CSS px, or have a `<label>` that does. A smaller one is a problem; its `spaced`
 * says whether a 24 CSS px circle on its centre stays clear of every other target and of every
 * other undersized target's circle (the SC's spacing exception), which a `wcag: "spacing"` entry
 * in scripts/gallery-check-exceptions.json needs.
 *
 * Text spacing: the SC's values (line height 1.5, letter spacing 0.12em, word spacing 0.16em,
 * 2em after a paragraph) are applied over every element, and each text run is compared with the
 * page at the default density before that: a run that a `hidden` or `clip` overflow now cuts off,
 * or that now overlaps another element's text, is a problem. A run already cut off or overlapping
 * before is not. At compact density the page is also compared before the values are applied.
 */
async function checkLayout(browser, baseUrl, checked) {
  const errors = [];
  const targets = [];
  const touch = [];
  const text = [];
  let measured = 0;
  let touched = 0;
  let runs = 0;
  let known;

  for (const density of ['', 'compact ']) {
    const query = density === '' ? '' : '&density=compact';
    await withLayoutPage(browser, baseUrl, { query }, async (page) => {
      measured += await measureTargets(page, checked, errors, {
        min: MIN_TARGET,
        where: density,
        problems: targets,
      });
      const layout = async (where) => {
        const found = await page.evaluate(inPage.textLayout);
        const items = [...found.clipped, ...found.overlaps];
        known ??= new Set(items.map((item) => item.key));
        for (const item of items) {
          if (known.has(item.key) || !checked(item.section)) continue;
          text.push({
            section: item.section,
            target: item.target,
            message: `${where}${item.message}`,
          });
        }
        runs += found.runs;
      };
      await layout(density);
      await page.addStyleTag({ content: TEXT_SPACING_CSS });
      await page.evaluate(
        // oxlint-disable-next-line no-undef -- runs inside the page
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      await layout(`${density}with text spacing: `);
    });
  }

  for (const [width, height] of [
    [390, 844],
    [320, 844],
  ]) {
    const where = `${width}px wide: `;
    const viewport = { width, height };
    await withLayoutPage(browser, baseUrl, { hasTouch: true, viewport }, async (page, sections) => {
      touched += await measureTargets(page, checked, errors, {
        min: TOUCH_TARGET,
        where,
        problems: touch,
        coarse: true,
      });
      for (const found of await page.evaluate(inPage.overflow, { sections, overlay: false })) {
        errors.push(`${where}${found.message}`);
      }
    });
  }

  return {
    'target-size': {
      errors,
      problems: targets,
      summary: `${measured} target(s) on the page and in overlays, at two densities, measured against ${MIN_TARGET}x${MIN_TARGET} CSS px`,
    },
    'touch-target': {
      errors: [],
      problems: touch,
      summary: `${touched} target(s) on the page and in overlays, at two widths with a coarse pointer, measured against ${TOUCH_TARGET} CSS px`,
    },
    'text-spacing': {
      errors: [],
      problems: text,
      summary: `${runs} text run(s) at two densities, before and with WCAG 1.4.12 spacing`,
    },
  };
}

/**
 * The text of `page`, on it and in each overlay, at the size it has: what is cut off or overlaps,
 * every run's font size, and the overlays that are partly off screen.
 */
async function measureText(page, checked, errors) {
  /** @type {{ items: any[], sizes: Map<any, any>, offScreen: any[], runs: number }} */
  const found = { items: [], sizes: new Map(), offScreen: [], runs: 0 };
  const record = async (roots, section, where) => {
    await page.evaluate(inPage.settled);
    const layout = await page.evaluate(inPage.textLayout, roots);
    found.runs += layout.runs;
    for (const item of [...layout.clipped, ...layout.overlaps]) {
      const inSection = section ?? item.section;
      if (!checked(inSection)) continue;
      found.items.push({
        key: `${where}${item.key}`,
        section: inSection,
        target: item.target,
        message: `${where}${item.message}`,
      });
    }
    for (const run of layout.sizes) {
      const inSection = section ?? run.section;
      if (!checked(inSection)) continue;
      found.sizes.set(`${where}${run.key}`, {
        section: inSection,
        target: run.target,
        where,
        size: run.size,
      });
    }
  };
  await record(null, null, '');
  const sections = (await page.evaluate(inPage.sections)).map((section) => section.id);
  await visitOverlays(page, sections.filter(checked), OPEN_ACTIONS, errors, async (open) => {
    const where = `${open.label} overlay: `;
    await record(open.overlay.added, open.id, where);
    for (const box of await page.evaluate(inPage.overflow, { sections: [], overlay: true })) {
      if (!box.offScreen) continue;
      found.offScreen.push({
        section: open.id,
        target: box.target,
        message: `${where}${box.message}`,
      });
    }
  });
  return found;
}

/**
 * Larger text (WCAG 1.4.4): each page `open(visit)` gives, one as it is and one with the root font
 * size doubled, with what the doubling broke. Returns `{ problems, runs }`.
 */
async function textSizeProblems(open, checked, errors) {
  const [usual, large] = [[], [TEXT_SIZE_CSS]];
  const measured = [];
  for (const styles of [usual, large]) {
    await open(async (page) => {
      for (const content of styles) await page.addStyleTag({ content });
      measured.push(await measureText(page, checked, errors));
    });
  }
  const [before, after] = measured;
  const known = new Set(before.items.map((item) => item.key));
  const problems = after.items
    .filter((item) => !known.has(item.key))
    .map((item) => ({ ...item, message: `at 200% text: ${item.message}` }));
  for (const [key, run] of after.sizes) {
    const size = before.sizes.get(key)?.size;
    // What only one of the two pages shows, such as other page numbers, has nothing to double.
    if (size === undefined || Math.abs(run.size / size - 2) < 0.02) continue;
    problems.push({
      section: run.section,
      target: run.target,
      message: `${run.where}${run.target} is ${size}px and ${run.size}px at 200% text, not doubled`,
    });
  }
  problems.push(
    ...after.offScreen.map((box) => ({ ...box, message: `at 200% text: ${box.message}` }))
  );
  return { problems, runs: after.runs };
}

async function checkTextSize(browser, baseUrl, checked) {
  const errors = [];
  const planted = await textSizeProblems(
    async (visit) => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      try {
        const page = await context.newPage();
        await page.setContent(TEXT_SIZE_FIXTURE);
        await page.evaluate(inPage.installDescribe);
        await visit(page);
      } finally {
        await context.close();
      }
    },
    () => true,
    errors
  );
  const messages = planted.problems.map((problem) => problem.message).join('\n');
  if (!messages.includes('not doubled')) errors.push('a size in pixels went unnoticed');
  if (!messages.includes('text "Row of 36px" in div[role=gridcell]')) {
    errors.push('a row height in pixels went unnoticed');
  }
  if (!messages.includes('partly off screen')) errors.push('a cut overlay went unnoticed');
  const { problems, runs } = await textSizeProblems(
    (visit) => withLayoutPage(browser, baseUrl, {}, visit),
    checked,
    errors
  );
  return { errors, problems, summary: `${runs} text run(s) on the page and in overlays at 200%` };
}

/** Calls `visit(page, sections)` with a light-theme gallery page in a context of its own. */
async function withLayoutPage(browser, baseUrl, { query = '', ...options }, visit) {
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 900 },
    ...options,
  });
  try {
    const page = await openGalleryPage(context, baseUrl, query);
    await visit(
      page,
      (await page.evaluate(inPage.sections)).map((section) => section.id)
    );
  } finally {
    await context.close();
  }
}

/**
 * Pushes every target of `page` under `min` CSS px to `problems`, also those inside each overlay,
 * measured while it is open, with the rest of the page for the spacing test. Their section is the
 * trigger's. With `coarse` only the height counts, and a target with `min` of room is no problem.
 * Returns how many targets it measured.
 */
async function measureTargets(page, checked, errors, { min, where, problems, coarse = false }) {
  const measure = async (within, section, label) => {
    const found = await page.evaluate(inPage.undersizedTargets, {
      selector: TARGET_SELECTOR,
      min,
      within,
      heightOnly: coarse,
    });
    for (const target of found.undersized) {
      const inSection = section ?? target.section;
      if (!checked(inSection) || (coarse && target.spaced)) continue;
      problems.push({
        section: inSection ?? PAGE_SECTION,
        target: target.label,
        spaced: target.spaced,
        message:
          `${where}${label}${target.label} is ${target.width}x${target.height} CSS px, under ` +
          (coarse ? `${min} high` : `${min}x${min}`) +
          (target.spaced ? '' : `, and its ${min}px circle meets another target`),
      });
    }
    return found.count;
  };
  let count = await measure(null, null, '');
  const sections = (await page.evaluate(inPage.sections)).map((section) => section.id);
  await visitOverlays(page, sections.filter(checked), OPEN_ACTIONS, errors, async (open) => {
    count += await measure(open.overlay.added, open.id, `${open.label} overlay: `);
  });
  return count;
}

/**
 * Right to left, on one light-theme page at `?dir=rtl`, by geometry:
 *   - at 320 CSS px no horizontal scroll, no demo wider than its frame, no overlay off screen;
 *   - the skip link is inside the viewport when focused, at 1280 and 320 CSS px;
 *   - every switch thumb is inside its track, "on" left of "off"; then each demo with a switch gets
 *     `dir="ltr"` (an LTR island in the RTL page) and "on" must be right of "off";
 *   - the toast stack is nearer the left edge, the inline end, than the right one;
 *   - every directional icon, on the page and in each open overlay, is drawn mirrored.
 * A run that includes the section showing a switch, a toast or a directional icon fails when it
 * found none to measure.
 */
async function checkRtl(browser, baseUrl, checked) {
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 900 },
  });
  try {
    const page = await openGalleryPage(context, baseUrl, '&dir=rtl');
    const errors = [];
    const problems = [];
    const report = (section, target, message) => {
      if (checked(section)) {
        problems.push({
          section: section ?? PAGE_SECTION,
          target,
          message: `${target} ${message}`,
        });
      }
    };

    const skipLink = async (width) => {
      await page.locator('.gallery-skip').focus({ timeout: 3000 });
      const rect = await page.evaluate(inPage.focusedRect);
      if (
        rect.left < 0 ||
        rect.top < 0 ||
        rect.right > rect.clientWidth ||
        rect.bottom > rect.clientHeight
      ) {
        const { left, top, right, bottom, clientWidth, clientHeight } = rect;
        report(
          null,
          'skip link',
          `is off screen when focused at ${width} CSS px (left ${left}, top ${top}, right ${right}, bottom ${bottom} in a ${clientWidth}x${clientHeight} viewport)`
        );
      }
      // oxlint-disable-next-line no-undef -- runs inside the page
      await page.evaluate(() => /** @type {any} */ (document.activeElement).blur());
    };
    await skipLink(1280);

    let switches = 0;
    const measureSwitches = async (dir, where) => {
      for (const found of await page.evaluate(inPage.switchThumbs)) {
        if (!checked(found.section)) continue;
        switches += 1;
        const target = `${where}${found.label} (${found.on ? 'on' : 'off'})`;
        if (!found.inside) report(found.section, target, 'has its thumb outside the track');
        // "on" sits at the inline end: left of the track's centre in RTL, right of it in LTR.
        const side = found.on === (dir === 'rtl') ? -1 : 1;
        if (found.offset * side <= 0) {
          report(
            found.section,
            target,
            `has its thumb on the ${side < 0 ? 'right' : 'left'} of the track in ${dir}`
          );
        }
      }
    };
    await measureSwitches('rtl', '');
    const setIsland = (on) =>
      page.evaluate((ltr) => {
        // oxlint-disable-next-line no-undef -- runs inside the page
        for (const demo of document.querySelectorAll('.gallery-demo:has(sb-switch)')) {
          if (ltr) demo.setAttribute('dir', 'ltr');
          else demo.removeAttribute('dir');
        }
      }, on);
    await setIsland(true);
    await measureSwitches('ltr', 'dir="ltr" island: ');
    await setIsland(false);

    let icons = 0;
    let toasts = 0;
    const measureIcons = async (section, where) => {
      for (const found of await page.evaluate(inPage.directionalIcons)) {
        const inSection = section ?? found.section;
        if (!checked(inSection)) continue;
        icons += 1;
        if (!found.mirrored) report(inSection, `${where}icon in ${found.label}`, 'is not mirrored');
      }
    };
    await measureIcons(null, '');
    const sections = (await page.evaluate(inPage.sections)).map((section) => section.id);
    const checkedSections = sections.filter(checked);
    await visitOverlays(page, checkedSections, OPEN_ACTIONS, errors, async ({ id, label }) => {
      await measureIcons(id, `${label} overlay: `);
      const stack = await page.evaluate(inPage.toastStack);
      if (stack === null) return;
      toasts += 1;
      if (stack.left >= stack.right) {
        report(
          id,
          `${label}: toast stack`,
          `is not at the inline end: ${Math.round(stack.left)}px from the left, ${Math.round(stack.right)}px from the right`
        );
      }
    });
    for (const [section, count, what] of [
      ['switch', switches, 'switch'],
      ['toast', toasts, 'toast stack'],
      ['date-picker', icons, 'directional icon'],
    ]) {
      if (checked(section) && count === 0) errors.push(`found no ${what} to measure`);
    }

    await page.setViewportSize(REFLOW_VIEWPORT);
    // What follows its own width, as sb-app-shell does, changes its form a frame after the resize.
    await page.evaluate(inPage.settled);
    await skipLink(320);
    const measureReflow = async (section, where) => {
      for (const found of await page.evaluate(inPage.overflow, {
        sections: checkedSections,
        overlay: section !== null,
      })) {
        const inSection = section ?? found.section;
        if (!checked(inSection)) continue;
        problems.push({
          section: inSection ?? PAGE_SECTION,
          target: `reflow: ${found.target}`,
          message: `${where}at 320 CSS px ${found.message}`,
        });
      }
    };
    await measureReflow(null, '');
    await visitOverlays(page, checkedSections, OPEN_ACTIONS, errors, ({ id, label }) =>
      measureReflow(id, `${label} overlay: `)
    );

    return {
      errors,
      problems,
      summary: `${switches} switch measurement(s), ${toasts} toast stack(s) and ${icons} directional icon(s) right to left`,
    };
  } finally {
    await context.close();
  }
}

/** Roles of an overlay that does not take focus when it opens. */
const PASSIVE_OVERLAY_ROLES = new Set(['status', 'alert', 'tooltip', 'listbox']);

/**
 * Keyboard operation, on one light-theme page:
 *   - `tabWalk` from `@statebloom/testing` presses Tab from the top of the page to the end and
 *     reports a stop with no visible focus indicator, a stop outside the viewport, a second Tab
 *     stop inside one composite widget, focus falling to <body> before the end, and a trap;
 *   - each `data-gallery-open` trigger is opened with its pattern's key (Enter; ArrowDown for a
 *     combobox; Shift+F10 for a context menu; arriving with Tab for a tooltip). Focus must then be
 *     inside the overlay, or stay on the trigger for an overlay that does not take focus (a status,
 *     a tooltip, a listbox driven by aria-activedescendant, or one with nothing focusable);
 *   - in a modal overlay, `expectFocusContained` presses Tab one full cycle and focus must stay in;
 *   - Escape (or Enter on the `data-gallery-close` button) closes it; after Escape focus must be
 *     back on the trigger, and after the button focus must not be on <body>;
 *   - a non-modal overlay that is not a status is opened again and Tab is pressed until focus
 *     leaves it: it must close then;
 *   - an overlay opened from inside another takes focus, and Escape closes it alone and returns focus to
 *     the control that opened it (`visitOverlays`);
 *   - a control with `aria-haspopup`, on the page or in an overlay, has `data-gallery-open`.
 */
async function checkKeyboard(
  browser,
  baseUrl,
  checked,
  { tabWalk, expectFocusContained },
  condition
) {
  // With macOS keyboard navigation off, Tab skips a tooltip's button trigger; Option+Tab reaches it.
  const reach = condition === 'macos-default-tab' ? 'Alt+Tab' : 'Tab';
  const errors = [];
  const problems = [];
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'reduce',
    viewport: { width: 1280, height: 900 },
  });
  try {
    const page = await openGalleryPage(context, baseUrl);
    const walk = await tabWalk(page, { group: SECTION_SELECTOR, maxStops: MAX_TAB_STOPS });
    if (walk.stops.length === 0) errors.push('Tab reached no control');
    for (const problem of walk.problems) {
      if (problem.kind === 'limit') {
        errors.push(problem.message);
        continue;
      }
      if (!checked(problem.stop.group)) continue;
      problems.push({
        section: problem.stop.group ?? PAGE_SECTION,
        target: `${problem.kind}: ${problem.stop.label}`,
        message: `Tab walk, ${problem.kind}: ${problem.stop.label}: ${problem.message}`,
      });
    }

    let opened = 0;
    const sections = (await page.evaluate(inPage.sections)).map((section) => section.id);
    for (const { id, trigger, label } of await galleryTriggers(page, sections.filter(checked))) {
      // `code` names the step, so an exception can match one step: open, placement, contain,
      // close, return or tab-out.
      const report = (code, message) =>
        problems.push({
          section: id,
          target: `${code}: ${label}`,
          message: `${label}: ${message}`,
        });
      const mode = (await trigger.getAttribute('data-gallery-open')) ?? '';
      const key =
        mode === 'contextmenu'
          ? 'Shift+F10'
          : mode === 'ArrowDown' || (await trigger.getAttribute('role')) === 'combobox'
            ? 'ArrowDown'
            : 'Enter';
      const how = mode === 'focus' ? reach : key;
      const open = async () => {
        // Leaving the previous step's control can leave its tooltip showing (Tab out of the last
        // overlay lands on the next trigger); blur first, so that tooltip is not counted as before.
        // oxlint-disable-next-line no-undef -- runs inside the page
        await page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur());
        await page.evaluate(inPage.rememberOverlays, OVERLAY_SELECTOR);
        await trigger.focus({ timeout: 5000 });
        if (mode === 'focus') {
          await page.keyboard.press(`Shift+${reach}`);
          await page.keyboard.press(reach);
        } else {
          await page.keyboard.press(key);
        }
        const found = await page
          .waitForFunction(inPage.findNewOverlay, OVERLAY_SELECTOR, { timeout: 3000 })
          .then(
            () => true,
            () => false
          );
        if (!found) return null;
        await focusPlaced(page);
        return page.evaluate(inPage.overlaySelectors, OVERLAY_SELECTOR);
      };
      const placement = () => trigger.evaluate(inPage.focusPlacement);
      const gone = () =>
        page.waitForFunction(inPage.overlayGone, undefined, { timeout: 1000 }).then(
          () => true,
          () => false
        );
      // Closes an overlay left open by a failed step, from inside it where Escape works.
      const forceClose = async () => {
        for (const step of [() => page.evaluate(inPage.focusIntoOverlay), () => trigger.focus()]) {
          await step();
          await page.keyboard.press('Escape');
          if (await gone()) return;
        }
        throw new Error('the overlay could not be closed again with Escape');
      };
      try {
        const overlay = await open();
        if (overlay === null) {
          report('open', `opened no overlay with ${how}`);
          continue;
        }
        opened += 1;
        const at = await placement();
        const passive =
          PASSIVE_OVERLAY_ROLES.has(at.role) ||
          at.activeDescendant ||
          at.disclosure ||
          !at.tabbable;
        if (!at.inLayer && !(at.onTrigger && !at.modal && at.role !== 'menu' && passive)) {
          report(
            'placement',
            `after ${how} focus is on ${at.label}, not inside the ${at.role} it opened`
          );
        }
        if (at.modal && at.inLayer) {
          await expectFocusContained(page, overlay.primary).catch((error) =>
            report('contain', `Tab leaves the modal ${at.role}: ${error.message}`)
          );
        }

        const closeButton = await trigger.getAttribute('data-gallery-close');
        if (closeButton === null) {
          await page.keyboard.press('Escape');
        } else {
          await page
            .locator(overlay.primary)
            .getByRole('button', { name: closeButton, exact: true })
            .focus({ timeout: 3000 });
          await page.keyboard.press('Enter');
        }
        if (!(await gone())) {
          report(
            'close',
            closeButton === null
              ? 'does not close on Escape'
              : `does not close on Enter on "${closeButton}"`
          );
          await forceClose();
        } else {
          const after = await placement();
          if (closeButton === null && !after.onTrigger) {
            report('return', `after Escape focus is on ${after.label}, not back on the trigger`);
          } else if (closeButton !== null && after.label === '<body>') {
            report('return', `after Enter on "${closeButton}" closes it, focus is on <body>`);
          }
        }

        // Tab out of a non-modal overlay: it must close once focus has left it.
        if (at.modal || at.role === 'status' || at.role === 'alert') continue;
        if ((await open()) === null) {
          report('open', `opened no overlay with ${how} the second time`);
          continue;
        }
        /** @type {any} */
        let left = null;
        for (let press = 0; press < MAX_LAYER_STOPS && left === null; press += 1) {
          await page.keyboard.press('Tab');
          const now = await placement();
          if (!now.inLayer && !now.onTrigger) left = now;
        }
        if (left === null) {
          report('tab-out', `Tab never moves focus out of the non-modal ${at.role}`);
          await forceClose();
        } else if (!(await gone())) {
          report('tab-out', `stays open after Tab moves focus out of it, to ${left.label}`);
          await forceClose();
        }
      } catch (error) {
        errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
        await page.keyboard.press('Escape').catch(() => {});
      }
    }

    // Overlays opened from inside another one, and controls that no check would open.
    const demos = sections.filter(checked).map((id) => `section[id="${id}"] .gallery-demo`);
    const unmarked = async (roots, where) => {
      for (const label of await page.evaluate(inPage.unmarkedTriggers, roots)) {
        errors.push(`${where}${label} opens a popup and has no data-gallery-open`);
      }
    };
    await unmarked(demos, '');
    await visitOverlays(page, sections.filter(checked), KEY_OPEN_ACTIONS, errors, async (open) => {
      const { id, trigger, label, overlay, outer } = open;
      await unmarked(overlay.added, `${label} overlay: `);
      if (outer === null) return undefined;
      opened += 1;
      const report = (code, message) =>
        problems.push({
          section: id,
          target: `${code}: ${label}`,
          message: `${label}: ${message}`,
        });
      const at = await trigger.evaluate(inPage.focusPlacement);
      if (!at.inLayer && !(at.onTrigger && at.activeDescendant)) {
        report('placement', `focus is on ${at.label}, not inside the ${at.role} it opened`);
      }
      return async () => {
        // The outer trigger, when opening this overlay closed the one that held its own trigger.
        const back = (await trigger.isVisible()) ? trigger : outer;
        const after = await back.evaluate(inPage.focusPlacement);
        if (!after.onTrigger) {
          report('return', `after Escape focus is on ${after.label}, not back on its trigger`);
        }
      };
    });
    return {
      errors,
      problems,
      summary: `${walk.stops.length} Tab stop(s), ${opened} overlay(s) opened from the keyboard`,
    };
  } finally {
    await context.close();
  }
}

/** The light theme's `--sb-app-bg`, the reference the other themes must differ from. */
async function readLightBackground(browser, baseUrl) {
  const context = await browser.newContext({ colorScheme: 'light' });
  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/index.html?theme=light`, { waitUntil: 'load' });
    return (await page.evaluate(inPage.theme)).appBg || null;
  } finally {
    await context.close();
  }
}

/** Every check in one engine; prints a line per check and returns false when any failed. */
async function checkEngine(browser, engine, baseUrl, options) {
  const { themes, sections, allSections, exceptions, checkExceptions, keyboard } = options;
  const condition = runCondition(engine);
  if (condition === 'macos-default-tab') {
    console.log(
      `note ${engine}: macOS keyboard navigation is off, so Tab skips buttons and links; a tooltip is reached with Option+Tab, and the "${condition}" exceptions apply`
    );
  }
  let passed = true;
  // The checks that do not depend on the theme run once, with the light theme.
  if (themes.includes('light')) {
    const full = sections.length === allSections.length;
    const checked = (section) => (section === null ? full : sections.includes(section));
    const results = {
      'forced-colors-focus': await checkForcedColorsFocus(browser, baseUrl, checked, keyboard),
      ...(await checkForcedColorsRendering(browser, engine, baseUrl, checked)),
      'reduced-motion': await checkReducedMotion(browser, baseUrl, checked),
      ...(await checkLayout(browser, baseUrl, checked)),
      'text-size': await checkTextSize(browser, baseUrl, checked),
      keyboard: await checkKeyboard(browser, baseUrl, checked, keyboard, condition),
      rtl: await checkRtl(browser, baseUrl, checked),
    };
    for (const [check, result] of Object.entries(results)) {
      const { failing, excepted } = applyCheckExceptions(
        check,
        result.problems,
        checkExceptions,
        condition
      );
      const lines = [...result.errors, ...failing];
      const tail = excepted > 0 ? `, ${excepted} excepted` : '';
      if (lines.length === 0) {
        console.log(`ok   ${engine} ${check}: ${result.summary}${tail}`);
        continue;
      }
      passed = false;
      console.error(`FAIL ${engine} ${check}: ${lines.length} problem(s)${tail}`);
      for (const line of lines) console.error(`    ${line}`);
    }
  }

  const lightBg = await readLightBackground(browser, baseUrl);
  // The light theme once more on a narrow, short screen: themes change colours, not layout.
  const runs = themes.flatMap((theme) => [
    { theme, narrow: false, label: theme },
    ...(theme === 'light' ? [{ theme, narrow: true, label: 'light at 320px' }] : []),
  ]);
  for (const { theme, narrow, label } of runs) {
    const result = await checkTheme(browser, baseUrl, theme, {
      sections,
      allSections,
      lightBg,
      exceptions,
      narrow,
    });
    const problems = result.failures.length + result.violations.length;
    if (problems === 0) {
      console.log(
        `ok   ${engine} ${label}: ${sections.length} section(s), ${result.overlays} overlay(s), axe clean` +
          (narrow ? '' : `, ${result.marks} mark(s) at 3:1 or more`) +
          (result.excepted > 0 ? `, ${result.excepted} excepted` : '')
      );
      continue;
    }
    passed = false;
    console.error(
      `FAIL ${engine} ${label}: ${result.failures.length} check(s), ${result.violations.length} axe violation(s)`
    );
    for (const failure of result.failures) console.error(`    ${failure}`);
    printViolations(`${engine} ${label}`, result.violations);
  }
  return { passed, condition };
}

function printViolations(label, violations) {
  const bySection = Map.groupBy(violations, (violation) => violation.section);
  for (const [section, inSection] of bySection) {
    for (const [rule, byRule] of Map.groupBy(inSection, (violation) => violation.rule)) {
      const first = byRule[0];
      console.error(`    [${label}] ${section}: ${rule} (${first.impact}) ${first.description}`);
      for (const violation of byRule) {
        console.error(`        ${violation.target}`);
        if (violation.contrast) console.error(`          ${violation.contrast}`);
      }
      console.error(`        ${first.helpUrl}`);
    }
  }
}

async function main() {
  const { values } = parseCliArgsOrExit(
    {
      browser: { type: 'string' },
      theme: { type: 'string' },
      section: { type: 'string' },
      'skip-build': { type: 'boolean' },
      report: { type: 'string' },
    },
    { usage: USAGE }
  );
  const allSections = sectionFileIds();
  const themes = values.theme === undefined ? THEMES : splitList(values.theme);
  const sections = values.section === undefined ? allSections : splitList(values.section);
  const engines = values.browser === undefined ? Object.keys(ENGINES) : splitList(values.browser);
  const unknown = [
    ...engines.filter((name) => !Object.hasOwn(ENGINES, name)).map((name) => `browser "${name}"`),
    ...themes.filter((id) => !THEMES.includes(id)).map((id) => `theme "${id}"`),
    ...sections.filter((id) => !allSections.includes(id)).map((id) => `section "${id}"`),
  ];
  if (unknown.length > 0 || engines.length === 0 || themes.length === 0 || sections.length === 0) {
    console.error(
      `${unknown.length > 0 ? `Unknown ${unknown.join(', ')}.` : 'Empty list.'}\n${USAGE}\n  sections: ${allSections.join(', ')}`
    );
    process.exit(2);
  }

  if (!values['skip-build']) {
    const filters = ['--filter', 'gallery...', '--filter', '@statebloom/testing'];
    const build = spawnSync('pnpm', [...filters, 'run', 'build'], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    if (build.error || build.status !== 0) {
      throw new SetupError(
        'the build failed (pnpm --filter gallery... --filter @statebloom/testing run build).'
      );
    }
  }
  if (!existsSync(join(DIST_DIR, 'index.html'))) {
    throw new SetupError(
      'examples/gallery/dist/index.html does not exist. Run without --skip-build, or: pnpm --filter gallery... run build'
    );
  }
  const exceptions = await loadExceptions();
  const checkExceptions = await loadCheckExceptions();
  const keyboard = await loadKeyboardHelpers();

  /** @type {import('node:http').Server | null} */
  let server = null;
  /** @type {import('@playwright/test').Browser | null} */
  let browser = null;
  const closeAll = async () => {
    await browser?.close().catch(() => {});
    if (server) await stopStaticServer(server);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      void closeAll().finally(() => process.exit(128 + osConstants.signals[signal]));
    });
  }

  let failed = false;
  /** The run conditions (CONDITIONS) some engine ran under. */
  const conditions = new Set();
  try {
    server = await startStaticServer(DIST_DIR);
    const baseUrl = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
    for (const engine of engines) {
      try {
        browser = await ENGINES[engine].launch();
      } catch (error) {
        throw new SetupError(
          `could not start ${engine}: ${error instanceof Error ? error.message.split('\n')[0] : error}\n  Install it with: pnpm exec playwright install ${engine}`
        );
      }
      const options = { themes, sections, allSections, exceptions, checkExceptions, keyboard };
      const result = await checkEngine(browser, engine, baseUrl, options);
      if (!result.passed) failed = true;
      if (result.condition !== null) conditions.add(result.condition);
      await browser?.close();
      browser = null;
    }

    // An exception may match in one engine only, so an entry is judged stale only on a run that
    // covers every engine (lib/gallery-stale.mjs has the rules). A sharded CI run judges the
    // reports of its engines together instead (scripts/check-gallery-stale.mjs).
    const report = {
      universe: { engines: Object.keys(ENGINES), themes: THEMES },
      engines,
      themes,
      everySection: values.section === undefined,
      conditions: [...conditions],
      exceptions,
      checkExceptions,
    };
    for (const line of staleFailures(report)) {
      failed = true;
      console.error(line);
    }
    if (values.report !== undefined) {
      await mkdir(dirname(values.report), { recursive: true });
      await writeFile(values.report, `${JSON.stringify(report)}\n`);
    }
  } finally {
    await closeAll();
  }
  console.log(failed ? 'check:gallery FAILED' : 'check:gallery passed');
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  if (error instanceof SetupError) {
    console.error(`check:gallery: ${error.message}`);
    process.exitCode = 2;
  } else {
    console.error('check:gallery: unhandled error:', error);
    process.exitCode = 1;
  }
});
