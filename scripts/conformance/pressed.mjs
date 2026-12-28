// scripts/conformance/pressed.mjs — the pointer-press measurement of probe.mjs (2.5.2), apart so that
// a test can run it against a page of its own.

const CONTROLS = [
  'button',
  'a',
  '[role=button]',
  '[role=checkbox]',
  '[role=switch]',
  '[role=tab]',
  'sb-accordion-trigger',
  'sb-toggle',
  'sb-radio',
  'sb-select-trigger',
].join(', ');

/**
 * The text of each control of the demo on `page` that changes its state when the pointer goes down,
 * before it is released. Each of the first 25 controls is scrolled into the window, pressed, and
 * released elsewhere.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>}
 */
export async function pressedControls(page) {
  const pressed = [];
  const controls = page.locator(`.gallery-demo :is(${CONTROLS})`);
  const total = Math.min(await controls.count(), 25);
  for (let index = 0; index < total; index += 1) {
    const control = controls.nth(index);
    if (!(await control.isVisible())) continue;
    await control.scrollIntoViewIfNeeded();
    const box = await control.boundingBox();
    if (box === null) continue;
    const state = () =>
      control.evaluate((el) =>
        ['aria-expanded', 'aria-checked', 'aria-pressed', 'aria-selected']
          .map((attribute) => el.getAttribute(attribute))
          .join()
      );
    const was = await state();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(30);
    if ((await state()) !== was) pressed.push(await control.innerText());
    await page.mouse.move(2, 890);
    await page.mouse.up();
  }
  return pressed;
}
