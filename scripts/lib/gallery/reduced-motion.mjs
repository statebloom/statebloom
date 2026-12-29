// scripts/lib/gallery/reduced-motion.mjs: a check of check:gallery.
//   - reduced-motion: with `prefers-reduced-motion: reduce`, every transition, CSS animation and Web
//     Animation that starts while the page loads, while each overlay opens, changes and closes, and
//     while each control is operated is recorded. Only a short fade and the turning ring of
//     something that is loading may run; scripts/lib/gallery-motion.mjs has the rule. See
//     `checkReducedMotion`.
import { recordMotion, recorderWorks, takeMotion } from '../gallery-motion.mjs';
import { PAGE_SECTION } from './config.mjs';
import { inPage } from './in-page.mjs';
import { OPEN_ACTIONS, openGalleryPage, visitOverlays } from './overlays.mjs';

/**
 * Reduced motion, on one light-theme page: what starts to animate while the page loads, while each
 * overlay opens, moves its highlight or month and closes, and while each other control is operated
 * once, with the mouse, or with an arrow key where that is what changes it. `motionProblem` in
 * scripts/lib/gallery-motion.mjs decides what may.
 */
export async function checkReducedMotion(browser, baseUrl, checked) {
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
