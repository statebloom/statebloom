// scripts/lib/gallery/forced-colors.mjs: the three checks of check:gallery in forced colors.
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
import { contrastProblems, forcedMarkContrasts, installContrast } from '../gallery-contrast.mjs';
import { prepareStates, replacesColours, stateProblems } from '../gallery-states.mjs';
import { PAGE_SECTION } from './config.mjs';
import { inPage } from './in-page.mjs';
import { MAX_TAB_STOPS } from './keyboard.mjs';
import {
  KEY_OPEN_ACTIONS,
  MAX_LAYER_STOPS,
  OPEN_ACTIONS,
  SECTION_SELECTOR,
  openGalleryPage,
  visitOverlays,
} from './overlays.mjs';

/**
 * Forced colors: every control reached with Tab draws a focus outline. `checked(section)` says
 * whether a stop's section (null for the page frame) is in this run. Returns `{ errors, problems,
 * summary }`: `errors` cannot be excepted, `problems` are `{ section, target, message }`.
 */
export async function checkForcedColorsFocus(browser, baseUrl, checked, { tabWalk }) {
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
export async function checkForcedColorsRendering(browser, engine, baseUrl, checked) {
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
