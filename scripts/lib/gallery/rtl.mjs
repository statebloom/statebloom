// scripts/lib/gallery/rtl.mjs: a check of check:gallery.
//   - rtl: at `?theme=light&dir=rtl` it measures geometry (`getBoundingClientRect`): the reflow
//     measurements above at 320 CSS px; the skip link on screen when focused; every switch thumb inside its
//     track with "on" left of "off", and the reverse inside a `dir="ltr"` island; the toast stack
//     at the inline end (the left); directional icons mirrored. See `checkRtl`.
import { PAGE_SECTION, REFLOW_VIEWPORT } from './config.mjs';
import { inPage } from './in-page.mjs';
import { OPEN_ACTIONS, openGalleryPage, visitOverlays } from './overlays.mjs';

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
export async function checkRtl(browser, baseUrl, checked) {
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
