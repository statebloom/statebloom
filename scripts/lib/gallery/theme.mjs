// scripts/lib/gallery/theme.mjs: the check that check:gallery runs in each theme. It proves that
//   - `?theme=<id>` reached <html data-theme> and changed the page's colours (`--sb-app-bg` and
//     `color-scheme` on <html>; every theme but `system` and `light` must differ from `light`),
//   - the rendered sections are exactly the files in examples/gallery/src/sections/, and none
//     shows the shell's "failed to render" state or an empty demo,
//   - the page has no page error, no console error, no failed request and no request to another
//     origin, and no iframe, which `runAxe` may not scan,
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
import AxeBuilder from '@axe-core/playwright';
import { contrastProblems, installContrast, markContrasts } from '../gallery-contrast.mjs';
import { DARK_THEMES, PAGE_SECTION, REFLOW_VIEWPORT } from './config.mjs';
import { findException } from './exceptions.mjs';
import { inPage } from './in-page.mjs';
import { OPEN_ACTIONS, visitOverlays } from './overlays.mjs';

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Runs axe over `include` (selectors) or the whole page and folds new violations into `state`.
 *
 * Legacy mode runs axe in the page alone. The default mode opens a blank page for every scan and loads
 * axe there again, to merge the results of iframes, which took about a quarter of a theme's time. Legacy
 * mode does not scan a cross-origin iframe, so `checkTheme` fails when the gallery holds any iframe.
 */
async function runAxe(page, state, include, fallbackSection) {
  let builder = new AxeBuilder({ page }).withTags(AXE_TAGS).setLegacyMode(true);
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
export async function checkTheme(browser, baseUrl, theme, options) {
  const { sections: selected, allSections, lightBg, exceptions, narrow = false } = options;
  const failures = [];
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const foreignRequests = [];
  let iframes = 0;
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
    page.on('frameattached', () => {
      iframes += 1;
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
    if (iframes > 0) {
      failures.push(
        `${iframes} iframe(s) attached: axe does not scan a cross-origin one in legacy mode (runAxe in scripts/lib/gallery/theme.mjs)`
      );
    }
    if (foreignRequests.length > 0) {
      failures.push(`requests to another origin:\n      ${foreignRequests.join('\n      ')}`);
    }
    return { failures, violations: state.violations, excepted: state.excepted, overlays, marks };
  } finally {
    await context.close();
  }
}

/** The light theme's `--sb-app-bg`, the reference the other themes must differ from. */
export async function readLightBackground(browser, baseUrl) {
  const context = await browser.newContext({ colorScheme: 'light' });
  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/index.html?theme=light`, { waitUntil: 'load' });
    return (await page.evaluate(inPage.theme)).appBg || null;
  } finally {
    await context.close();
  }
}
