// scripts/lib/gallery/keyboard.mjs: a check of check:gallery.
//   - keyboard: `tabWalk` from `@statebloom/testing` presses Tab from the top of the page to the
//     end (no stop without a visible focus indicator, outside the viewport or second inside one
//     composite widget; no focus on <body> before the end; no trap). Each `data-gallery-open`
//     trigger is then opened with its pattern's key (Enter, ArrowDown for a combobox, Shift+F10
//     for a context menu, Tab for a tooltip): focus must land in the overlay (or stay on the
//     trigger for one that takes no focus), Tab must cycle inside a modal one
//     (`expectFocusContained`), Escape must return focus to the trigger, and a non-modal one must
//     close once Tab moves focus out of it. A control with `aria-haspopup` and no
//     `data-gallery-open` fails. See `checkKeyboard`.
// This walk and that of forced-colors.mjs import the helpers from packages/testing/dist, which the build step builds.
import { existsSync } from 'node:fs';
import { PAGE_SECTION, SetupError } from './config.mjs';
import { inPage } from './in-page.mjs';
import {
  KEY_OPEN_ACTIONS,
  MAX_LAYER_STOPS,
  OVERLAY_SELECTOR,
  SECTION_SELECTOR,
  focusPlaced,
  galleryTriggers,
  openGalleryPage,
  visitOverlays,
} from './overlays.mjs';

const TESTING_DIST = new URL('../../../packages/testing/dist/index.js', import.meta.url);
/** Upper bound on Tab presses in one walk; the gallery has a few hundred stops. */
export const MAX_TAB_STOPS = 1000;

/**
 * `tabWalk` and `expectFocusContained` from the built `@statebloom/testing`
 * (packages/testing/dist), the helpers an adopter uses for the same checks.
 */
export async function loadKeyboardHelpers() {
  if (!existsSync(TESTING_DIST)) {
    throw new SetupError(
      'packages/testing/dist/index.js does not exist. Run without --skip-build, or: pnpm --filter @statebloom/testing run build'
    );
  }
  return import(TESTING_DIST.href);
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
export async function checkKeyboard(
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
