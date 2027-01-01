// scripts/lib/gallery/overlays.mjs: opens a page of the gallery, and each overlay in it, for the checks of check:gallery.
//
// A `data-gallery-open` trigger says how it is operated: empty for a click, `focus` to focus it (a tooltip), `contextmenu` for a
// right-click (a context menu), `ArrowDown` to focus it and press that key (a combobox). A trigger inside an overlay (a submenu's
// item, a select in a dialog) is operated with that overlay open, and closing what it opens must leave the outer one open. For an
// overlay that Escape does not close (a toast), the trigger's `data-gallery-close` names a button inside the overlay by its
// accessible name, which is clicked instead.
import { inPage } from './in-page.mjs';

export const SECTION_SELECTOR = 'section[data-testid^="gallery.section."]';
/** Upper bound on Tab presses inside one open overlay. */
export const MAX_LAYER_STOPS = 50;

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
export const OPEN_ACTIONS = new Map([
  ['', (trigger) => trigger.click({ timeout: 5000 })],
  ['focus', (trigger) => trigger.focus({ timeout: 5000 })],
  ['contextmenu', (trigger) => trigger.click({ button: 'right', timeout: 5000 })],
  ['ArrowDown', openWithArrowDown],
]);

/**
 * The same, from the keyboard: focus the trigger, then press the key its pattern opens with. A
 * tooltip opens on focus.
 */
export const KEY_OPEN_ACTIONS = new Map([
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
export const OVERLAY_SELECTOR = [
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

/**
 * Every visible `data-gallery-open` trigger in `sections`, as `{ id, trigger, label }`. A hidden one
 * is inside an overlay; `visitOverlays` opens it from there.
 */
export async function galleryTriggers(page, sections) {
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
export const focusPlaced = (page) =>
  page.waitForFunction(inPage.focusPlaced, null, { timeout: 1000 }).catch(() => {});

/**
 * Waits for the animations that end: an overlay that is fading has neither its contrast nor its size, and
 * one that has closed still shows.
 */
const animationsOver = (page) =>
  page.evaluate(() =>
    Promise.allSettled(
      // oxlint-disable-next-line no-undef -- runs inside the page
      document
        .getAnimations()
        .filter(({ effect }) => Number.isFinite(effect?.getComputedTiming().endTime))
        .map(({ finished }) => finished)
    ).then(() => undefined)
  );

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
  await animationsOver(page);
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
export async function visitOverlays(page, sections, actions, errors, visit) {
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
  await animationsOver(page);
}

/**
 * Loads a fresh light-theme page of the gallery in `context`, with `query` added to its address;
 * returns the page.
 */
export async function openGalleryPage(context, baseUrl, query = '') {
  const page = await context.newPage();
  await page.goto(`${baseUrl}/index.html?theme=light${query}`, { waitUntil: 'load' });
  await page.waitForSelector('section[data-testid^="gallery.section."]', { timeout: 10_000 });
  await page.evaluate(inPage.installDescribe);
  return page;
}

/** Calls `visit(page, sections)` with a light-theme gallery page in a context of its own. */
export async function withLayoutPage(browser, baseUrl, { query = '', ...options }, visit) {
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
